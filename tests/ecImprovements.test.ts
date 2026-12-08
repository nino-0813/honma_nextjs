import { afterEach, expect, it, vi } from 'vitest';
import { annualShipmentSummary } from '../lib/subscriptionAnnualSummary';
import { productReviewCategory, reviewFields } from '../lib/reviews';

afterEach(() => vi.useRealTimers());

it('accepts anonymous reviews and validates the public categories and message', () => {
  expect(reviewFields('  ', '亀の尾', ' おいしい ')).toEqual({ name: '匿名', category: '亀の尾', comment: 'おいしい' });
  expect(() => reviewFields('A', 'unknown', 'text')).toThrow();
  expect(() => reviewFields(null, 'その他', '  ')).toThrow();
  expect(productReviewCategory({ title: '精米5kg', subcategories: ['yearly', 'kamenoo'] })).toBe('亀の尾');
  expect(productReviewCategory({ title: 'しいたけ' })).toBe('その他');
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
