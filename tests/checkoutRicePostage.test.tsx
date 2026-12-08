import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import Checkout from '../app/(main)/checkout/page';
import { CartContext } from '../providers/CartProvider';
import type { CartItem } from '../types';

const mock = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn(), router: { push: vi.fn() } }));
vi.mock('next/navigation', () => ({ useRouter: () => mock.router, usePathname: () => '/checkout' }));
vi.mock('@/lib/supabase', () => ({ supabase: {
  from: mock.from, rpc: mock.rpc,
  auth: {
    getSession: async () => ({ data: { session: { user: { id: 'buyer', email: 'buyer@example.invalid' } } } }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } })
  }
} }));
vi.mock('@stripe/stripe-js', () => ({ loadStripe: () => null }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('shows only rice postage as a negative line and sends the same order total for payment', async () => {
  const items = ['お米', '野菜', 'しいたけ'].map((category, i) => ({
    product: { id: String(i), title: category, category, handle: 'product-' + i, price: 1000, image: '/fixture.png' },
    quantity: 1, purchaseType: 'one_time'
  })) as CartItem[];
  const links = items.map(({ product }) => ({ product_id: product.id, shipping_method_id: product.id === '2' ? 'cool' : 'standard' }));
  const methods = [
    { id: 'standard', name: '通常便', fee_type: 'uniform', uniform_fee: 800, max_items_per_box: 3 },
    { id: 'cool', name: 'クール便', fee_type: 'uniform', uniform_fee: 400, max_items_per_box: 3 }
  ];
  mock.from.mockImplementation((table: string) => ({ select: () => ({
    eq: () => ({ single: async () => ({ data: { prefecture: '新潟県', postal_code: '9500000' } }) }),
    in: async () => ({ data: table === 'product_shipping_methods' ? links : methods })
  }) }));
  mock.rpc.mockResolvedValue({ data: [{ id: 'coupon', name: 'お米送料無料', code: 'RICE',
    discount_type: 'free_shipping', applies_to_all: true, usage_limit: null, min_order_amount: null }] });
  const payments = vi.fn(async (_url: string, _options: RequestInit) => Response.json({ clientSecret: 'fixture', paymentIntentId: 'pi_fixture' }));
  vi.stubGlobal('fetch', payments);
  const noop = () => {};
  render(<CartContext.Provider value={{ cartItems: items, restoreCart: noop, addToCart: noop, clearCart: noop,
    removeFromCart: noop, updateQuantity: noop, openCart: noop }}><Checkout /></CartContext.Provider>);
  const amount = (label: string) => screen.getByText(label, { exact: true }).parentElement?.textContent;
  await waitFor(() => expect(amount('送料')).toContain('¥2,000'));
  expect(amount('合計')).toContain('¥5,000');
  fireEvent.change(screen.getByPlaceholderText('クーポンコードを入力'), { target: { value: 'RICE' } });
  fireEvent.click(screen.getByRole('button', { name: '適用' }));
  await waitFor(() => expect(amount('お米の単品送料の値引き')).toContain('-¥800'));
  expect(amount('送料')).toContain('¥2,000');
  expect(amount('合計')).toContain('¥4,200');
  await waitFor(() => {
    const call = payments.mock.calls.at(-1)!;
    expect(call[0]).toBe('/api/create-payment-intent');
    expect(JSON.parse(String(call[1].body))).toMatchObject({ amount: 4200, metadata: { shippingCost: '2000' },
      shipping_coupon: { code: 'RICE', discount: 800 } });
  });
  fireEvent.click(screen.getByRole('button', { name: '削除' }));
  await waitFor(() => expect(amount('合計')).toContain('¥5,000'));
  expect(screen.queryByText('お米の単品送料の値引き')).toBeNull();
});
