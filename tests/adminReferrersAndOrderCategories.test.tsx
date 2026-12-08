import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import CustomerEditor from '../admin/CustomerEditor';
import CustomerList from '../admin/CustomerList';
import Orders from '../admin/Orders';
import { matchesOrderCategories, UNKNOWN_ORDER_CATEGORY } from '../lib/productCategories';

const mock = vi.hoisted(() => ({
  from: vi.fn(), rpc: vi.fn(), push: vi.fn(), route: 'new', options: [] as any[],
  customerUpdate: vi.fn(), orders: [] as any[], products: [] as any[],
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mock.push }), useParams: () => ({ id: mock.route }), useSearchParams: () => null,
}));
vi.mock('@/lib/supabase', () => ({ supabase: { from: mock.from, rpc: mock.rpc } }));
beforeEach(() => {
  mock.route = 'new';
  mock.options = [{ id: 'person', display_name: '例示 太郎', customer_id: 'crm-person' }];
  mock.rpc.mockImplementation(async () => ({ data: mock.options }));
  vi.spyOn(window, 'alert').mockImplementation(() => {});
  mock.from.mockImplementation((table: string) => {
    const query = {
      select: () => query, order: () => query, eq: () => query,
      range: async () => {
        const data = table === 'orders' ? mock.orders : table === 'products' ? mock.products : [];
        return { data, count: data.length, error: null };
      },
      single: async () => ({ data: { last_name: '購入者', referrer_name: '登録外の氏名' } }),
      then: (resolve: (value: any) => void) => resolve({ data: [], error: null }),
      insert: async (row: any) => {
        if (table === 'customer_referrers') mock.options.push({ id: 'added', ...row, customer_id: null });
        return { error: null };
      },
      update: (payload: any) => { mock.customerUpdate(payload); return query; },
      delete: () => query,
    };
    return query;
  });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.restoreAllMocks(); mock.orders = []; mock.products = []; });

it('registers a name on the list and offers it in the customer editor', async () => {
  render(<CustomerList />);
  fireEvent.click(screen.getByRole('button', { name: '紹介者追加' }));
  fireEvent.change(screen.getByRole('textbox', { name: '紹介者氏名' }), { target: { value: '  新規　 花子  ' } });
  fireEvent.click(screen.getByRole('button', { name: '登録' }));
  await screen.findByText('新規 花子さんを紹介者に追加しました。');
  cleanup();
  render(<CustomerEditor />);
  const selector = await screen.findByRole('combobox', { name: '紹介者氏名' });
  await waitFor(() => expect(within(selector).getByRole('option', { name: '新規 花子' })).toBeTruthy());
  expect(screen.queryByRole('textbox', { name: '紹介者氏名' })).toBeNull();
});

it('preserves a historical referrer on other edits and saves the chosen name and CRM id together', async () => {
  mock.route = 'buyer';
  render(<CustomerEditor />);
  const selector = await screen.findByRole('combobox', { name: '紹介者氏名' });
  const legacy = within(selector).getByRole('option', { name: /登録外の氏名/ }) as HTMLOptionElement;
  expect(legacy.disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: /保存/ }));
  await waitFor(() => expect(mock.customerUpdate).toHaveBeenCalledTimes(1));
  expect(mock.customerUpdate.mock.calls[0][0]).not.toHaveProperty('referred_by_customer_id');
  fireEvent.change(selector, { target: { value: 'person' } });
  fireEvent.click(screen.getByRole('button', { name: /保存/ }));
  await waitFor(() => expect(mock.customerUpdate).toHaveBeenLastCalledWith(expect.objectContaining({
    referrer_name: '例示 太郎', referred_by_customer_id: 'crm-person',
  })));
});

it('shows each matching order once across selected categories, including unresolved historical items on request', async () => {
  mock.products = [{ id: 'rice', category: 'お米' }, { id: 'mushroom', handle: 'sadonko-donko', category: 'お米' }];
  mock.orders = [['rice'], ['mushroom'], ['rice','mushroom'], ['deleted']].map((ids, i) => ({
    id: 'order-' + i, order_number: 'TEST-' + i, created_at: '2026-12-01', total: 1200, email: '', last_name: '購入者',
    order_status: 'processing', payment_status: 'paid', order_items: ids.map(product_id => ({ product_id, product_title: product_id, quantity: 1 })),
  }));
  render(<Orders />);
  await screen.findByText('TEST-0', { exact: false });
  fireEvent.click(screen.getByRole('button', { name: 'フィルター' }));
  const table = within(screen.getByRole('table'));
  const rows = () => table.getAllByRole('row').length - 1;
  expect(rows()).toBe(4);
  fireEvent.click(screen.getByRole('checkbox', { name: 'お米' }));
  expect(rows()).toBe(2);
  fireEvent.click(screen.getByRole('checkbox', { name: '原木しいたけ' }));
  expect(rows()).toBe(3);
  fireEvent.click(screen.getByRole('checkbox', { name: UNKNOWN_ORDER_CATEGORY }));
  expect(rows()).toBe(4);
  expect(matchesOrderCategories([{product_id:'old'}], ['ワケあり'], new Map([['old', {categories:['訳あり','チケット']}]]))).toBe(true);
});
