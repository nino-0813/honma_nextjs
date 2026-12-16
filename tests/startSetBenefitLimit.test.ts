// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getStartSetPurchaseState, exceedsStartSetBenefitLimit } from '../lib/startSetPurchase';
import { buildYamatoRows, type YamatoOrder } from '../lib/yamatoExport';

// Synthetic fixtures only, not customer records.
const mock = vi.hoisted(() => ({ create: vi.fn(), hasHistory: false }));
vi.mock('stripe', () => ({ default: class {
  paymentIntents = { create: mock.create };
  customers = { list: vi.fn(), create: vi.fn() };
} }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({
  auth: { getUser: async () => ({ data: { user: { id: 'user' } }, error: null }) },
  from: (table: string) => {
    const q: any = {
      select: () => q, eq: () => q, or: () => q, limit: () => q,
      in: async () => ({ data: table === 'products' ? [{ id: 'set', handle: 'start-set', price: 2000, variants_config: [] }] : [], error: null }),
      maybeSingle: async () => ({ data: mock.hasHistory ? { id: 'old' } : null, error: null }),
    };
    return q;
  },
}) }));
import { POST } from '../app/api/create-payment-intent/route';

const benefit = (quantity: number, variant = '白米') => ({ product: { id: 'set', handle: 'start-set', isFreeShipping: true } as any, quantity, variant });
const regular = (quantity: number) => ({ product: { id: 'set', handle: 'start-set', isFreeShipping: false } as any, quantity });

describe('cart limit for first-purchase trial sets', () => {
  it.each([
    [[benefit(2)], false], [[benefit(2, '玄米')], false], [[benefit(1), benefit(1, '玄米')], false],
    [[benefit(2), benefit(1, '玄米')], true], [[benefit(3)], true],
  ])('counts white and brown rice together: %#', (items, exceeds) => {
    expect(exceedsStartSetBenefitLimit(items)).toBe(exceeds);
    expect(Boolean(getStartSetPurchaseState(items).issue)).toBe(exceeds);
  });
  it('does not limit customers without the benefit', () => {
    expect(exceedsStartSetBenefitLimit([regular(5)])).toBe(false);
    expect(getStartSetPurchaseState([regular(5)]).issue).toBeNull();
  });
});

describe('server check for trial sets', () => {
  beforeEach(() => {
    vi.stubEnv('STRIPE_SECRET_KEY', 'fixture'); vi.stubEnv('SUPABASE_URL', 'http://localhost:1');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'fixture');
    mock.hasHistory = false;
    mock.create.mockResolvedValue({ id: 'pi_fixture', client_secret: 'fixture', livemode: false });
  });
  afterEach(() => { vi.resetAllMocks(); vi.unstubAllEnvs(); });
  const checkout = (items: any[]) => POST(new Request('http://localhost/api/create-payment-intent', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ amount: 1000, idempotency_key: 'test_fixture_key', auth_access_token: 'token', items }),
  }));
  const line = (quantity: number, free = true, price = 1800) => ({ product_id: 'set', unit_price: price, quantity, free_shipping: free });

  it('accepts two discounted sets, including one white and one brown', async () => {
    expect((await checkout([line(2)])).status).toBe(200);
    expect((await checkout([line(1), line(1)])).status).toBe(200);
  });
  it('rejects a third discounted set even when split across white and brown', async () => {
    const response = await checkout([line(2), line(1)]);
    expect(response.status).toBe(409);
    expect((await response.json()).error).toContain('2セットまで');
    expect(mock.create).not.toHaveBeenCalled();
  });
  it('checks price on every trial-set line, not just the first', async () => {
    expect((await checkout([line(1), line(1, true, 2000)])).status).toBe(409);
  });
  it('keeps regular price and no quantity limit for customers without the benefit', async () => {
    mock.hasHistory = true;
    expect((await checkout([line(5, false, 2000)])).status).toBe(200);
  });
});

describe('Yamato label for first-purchase trial sets', () => {
  const order = (shippingMethod: string, items = [
    { product_id: 'set', product_title: '３品種お試しセット', variant: '白米3個セット（コシヒカリ・亀の尾・にこまる）', quantity: 1 },
    { product_id: 'set', product_title: '３品種お試しセット', variant: '玄米3個セット（コシヒカリ・亀の尾・にこまる）', quantity: 1 },
  ]): YamatoOrder => ({
    id: 'o', order_number: '00009999', last_name: '試験', first_name: '購入者', phone: '010-0000-0001',
    billing_postal_code: '0123456', billing_prefecture: '試験県', billing_city: '試験市', billing_address: '試験町1',
    shipping_address: '試験県試験市試験町1', shipping_postal_code: '012-3456', shipping_method: shippingMethod, order_items: items,
  });
  it('puts white and brown benefit sets on one label (one box)', () => {
    const rows = buildYamatoRows([order('[]')]);
    expect(rows).toHaveLength(1);
    expect(rows[0][27]).toBe('３品種お試しセット（白米×1・玄米×1）');
  });
  it('leaves orders that paid trial-set shipping unchanged', () => {
    const rows = buildYamatoRows([order(JSON.stringify([{ shipping_method_id: 'm', cost: 900, items: '３品種お試しセット（白米）×1 / ３品種お試しセット（玄米）×1' }]))]);
    expect(rows).toHaveLength(2);
  });
});
