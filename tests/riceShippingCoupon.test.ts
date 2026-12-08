import { expect, it } from 'vitest';
import { riceShippingQuote, type RiceCouponLine } from '../lib/riceShippingCoupon';
import { singlePurchaseShippingPlan } from '../lib/shippingRates';
import { validateRiceShippingCoupon } from '../lib/validateRiceShippingCoupon';

const line = (id: string, rice: boolean, quantity = 1): RiceCouponLine => ({
  product_id: id, title: id, quantity, free: false, purchaseType: 'one_time', product: { category: rice ? 'お米' : 'その他' }
});
const links = { a: ['box'], b: ['box'], c: ['box'] };
const methods = [{ id: 'box', fee_type: 'uniform', max_items_per_box: 2, uniform_fee: 800 }];
const quote = (lines: RiceCouponLine[], allowed: string[] | null = null) => riceShippingQuote(lines, allowed, links, methods, '新潟県');

it('discounts the eligible rice postage even when other products use the same shipping method', () => {
  expect(quote([line('a', true)])).toEqual({ shipping: 800, discount: 800 });
  expect(quote([line('a', true, 2), line('b', false)])).toEqual({ shipping: 1600, discount: 800 });
  expect(quote([line('a', true, 2), line('b', true)], ['a']).discount).toBe(800);
  expect(quote([line('a', true), line('b', false)])).toEqual({ shipping: 1600, discount: 800 });
  expect(quote([line('a', true), line('b', true), line('c', false)])).toEqual({ shipping: 2400, discount: 1600 });
  expect(quote([line('a', true, 3), line('b', true), line('c', false)], ['a'])).toEqual({ shipping: 3200, discount: 1600 });
  expect(quote([line('a', true), { ...line('b', false), free: true }])).toEqual({ shipping: 800, discount: 800 });
  for (const ineligible of [line('a', false), { ...line('a', true), purchaseType: 'subscription' }, { ...line('a', true), free: true }])
    expect(() => quote([ineligible])).toThrow();
});

it('retains each excluded product’s configured fee, including a region-based rate', () => {
  const lines = [line('a', true), line('b', false), line('c', false)];
  const mapping = { a: ['rice'], b: ['regional'], c: ['sized'] };
  const rates = [
    { id: 'rice', fee_type: 'uniform', uniform_fee: 800 },
    { id: 'regional', fee_type: 'area', area_fees: { shinetsu: 600, kanto_area: 700 } },
    { id: 'sized', fee_type: 'size', size_fees: { small: { size: 60, max_items_per_box: 2, area_fees: { shinetsu: 400, kanto_area: 450 } } } }
  ];
  const plan = singlePurchaseShippingPlan(lines, mapping, rates, '新潟県');
  expect(plan.lines.map(line => line.cost)).toEqual([800, 600, 400]);
  expect(plan.byMethod.sized.sizeBreakdownText).toContain('60サイズ×1箱');
  expect(riceShippingQuote(lines, null, mapping, rates, '新潟県')).toEqual({ shipping: 1800, discount: 800 });
  expect(riceShippingQuote(lines, null, mapping, rates, '東京都')).toEqual({ shipping: 1950, discount: 800 });
});

it('checks the displayed shipping discount and payment amount against catalog and rate data', async () => {
  const tables: Record<string, any[]> = { products: [{ id: 'a', category: 'お米', title: 'コシヒカリ', price: 1800 }],
    product_shipping_methods: [{ product_id: 'a', shipping_method_id: 'box' }], shipping_methods: methods };
  const db = { rpc: async () => ({ data: [{ is_active: true, discount_type: 'free_shipping', applies_to_all: true }] }),
    from: (table: string) => ({ select: () => ({ data: tables[table], in: () => ({ data: tables[table] }) }) }) };
  const body = { shipping_coupon: { code: 'RICE', prefecture: '新潟県', discount: 800 }, amount: 1800,
    metadata: { shippingCost: 800 }, items: [{ product_id: 'a', quantity: 1, purchase_type: 'one_time', unit_price: 1800 }] };
  await expect(validateRiceShippingCoupon(db, body)).resolves.toBeUndefined();
  tables.products.push({ id: 'b', category: 'その他', title: '野菜', price: 500 }, { id: 'c', category: 'その他', title: 'しいたけ', price: 700 });
  tables.product_shipping_methods.push({ product_id: 'b', shipping_method_id: 'box' }, { product_id: 'c', shipping_method_id: 'box' });
  const mixed = { ...body, items: [...body.items,
    { product_id: 'b', quantity: 1, purchase_type: 'one_time', unit_price: 500 },
    { product_id: 'c', quantity: 1, purchase_type: 'one_time', unit_price: 700 }], amount: 4600, metadata: { shippingCost: 2400 } };
  await expect(validateRiceShippingCoupon(db, mixed)).resolves.toBeUndefined();
  await expect(validateRiceShippingCoupon(db, { ...mixed, amount: 3000, shipping_coupon: { ...body.shipping_coupon, discount: 2400 } })).rejects.toThrow();
  await expect(validateRiceShippingCoupon(db, { ...mixed, amount: 3800, metadata: { shippingCost: 1600 } })).rejects.toThrow();
  await expect(validateRiceShippingCoupon(db, { ...body, amount: 1700 })).rejects.toThrow();
  await expect(validateRiceShippingCoupon(db, { ...body, items: [{ ...body.items[0], purchase_type: 'subscription' }] })).rejects.toThrow();
});
