import { afterEach, expect, it, vi } from 'vitest';
import { annualShipmentSummary } from '../lib/subscriptionAnnualSummary';
import { productReviewCategory, reviewFields } from '../lib/reviews';
import { riceShippingQuote, type RiceCouponLine } from '../lib/riceShippingCoupon';
import { validateRiceShippingCoupon } from '../lib/validateRiceShippingCoupon';

afterEach(() => vi.useRealTimers());

it('accepts anonymous reviews and validates the public categories and message', () => {
  expect(reviewFields('  ', '亀の尾', ' おいしい ')).toEqual({ name: '匿名', category: '亀の尾', comment: 'おいしい' });
  expect(() => reviewFields('A', 'unknown', 'text')).toThrow();
  expect(() => reviewFields(null, 'その他', '  ')).toThrow();
  expect(productReviewCategory({ title: '精米5kg', subcategories: ['yearly', 'kamenoo'] })).toBe('亀の尾');
  expect(productReviewCategory({ title: 'しいたけ' })).toBe('その他');
});

const line = (id: string, rice: boolean, quantity = 1): RiceCouponLine => ({
  product_id: id, title: id, quantity, free: false, purchaseType: 'one_time', product: { category: rice ? 'お米' : 'その他' }
});
const links = { a: ['box'], b: ['box'], c: ['box'] };
const methods = [{ id: 'box', fee_type: 'uniform', max_items_per_box: 2, uniform_fee: 800 }];
const quote = (lines: RiceCouponLine[], allowed: string[] | null = null) => riceShippingQuote(lines, allowed, links, methods, '新潟県');

it('discounts only the extra postage for eligible rice, with the same box rules as checkout', () => {
  expect(quote([line('a', true)])).toEqual({ shipping: 800, discount: 800 });
  expect(quote([line('a', true, 2), line('b', false)])).toEqual({ shipping: 1600, discount: 800 });
  expect(quote([line('a', true, 2), line('b', true)], ['a']).discount).toBe(800);
  expect(() => quote([line('a', true), line('b', false)])).toThrow(/対象の送料/);
  for (const ineligible of [line('a', false), { ...line('a', true), purchaseType: 'subscription' }, { ...line('a', true), free: true }])
    expect(() => quote([ineligible])).toThrow();
});

it('checks the displayed shipping discount and payment amount against catalog and rate data', async () => {
  const tables: Record<string, any[]> = { products: [{ id: 'a', category: 'お米', title: 'コシヒカリ', price: 1800 }],
    product_shipping_methods: [{ product_id: 'a', shipping_method_id: 'box' }], shipping_methods: methods };
  const db = { rpc: async () => ({ data: [{ is_active: true, discount_type: 'free_shipping', applies_to_all: true }] }),
    from: (table: string) => ({ select: () => ({ data: tables[table], in: () => ({ data: tables[table] }) }) }) };
  const body = { shipping_coupon: { code: 'RICE', prefecture: '新潟県', discount: 800 }, amount: 1800,
    metadata: { shippingCost: 800 }, items: [{ product_id: 'a', quantity: 1, purchase_type: 'one_time', unit_price: 1800 }] };
  await expect(validateRiceShippingCoupon(db, body)).resolves.toBeUndefined();
  await expect(validateRiceShippingCoupon(db, { ...body, amount: 1700 })).rejects.toThrow();
  await expect(validateRiceShippingCoupon(db, { ...body, items: [{ ...body.items[0], purchase_type: 'subscription' }] })).rejects.toThrow();
});

it('reconstructs a contract without ledger links, retaining delivered rice after cancellation', () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date('2027-09-02T00:00:00Z'));
  const source = { seasons: [{ id: 's', harvest_year: 2026 }] };
  const sub = { id: 'contract', stripe_subscription_id: 'sub', status: 'active', interval: 'monthly',
    created_at: '2026-11-01', next_billing_at: '2027-09-10', metadata: {} };
  const order = { id: 'o', stripe_subscription_id: 'sub', order_status: 'delivered', created_at: '2026-11-01',
    order_items: [{ id: 'i', product_title: 'にこまる５ｋｇ', quantity: 2, is_subscription: true }] };
  const row = (orders: any[], contract: any = sub) => annualShipmentSummary(source, 's', orders, [contract]).rows.find(r => r.key === 'nikomaru');
  expect(row([order])).toMatchObject({ shipped: 10, planned: 20 }); // September and October
  expect(row([order], { ...sub, status: 'canceled' })).toMatchObject({ shipped: 10, planned: 0 });
  const september = { ...order, id: 'r', created_at: '2027-09-01', subscription_shipping_date: '2027-09-15',
    order_items: [{ ...order.order_items[0], id: 'j' }] };
  expect(row([order, september])).toMatchObject({ shipped: 20, planned: 10 });
  expect(row([{ ...order, order_items: [{ ...order.order_items[0], product_title: '重量不明' }] }])).toMatchObject({ shipped: 0, planned: 0 });
});
