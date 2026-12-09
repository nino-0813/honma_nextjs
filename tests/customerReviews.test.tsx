import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import CustomerReviews from '../components/CustomerReviews';
import ReviewForm from '../app/(main)/reviews/new/page';
import AdminReviews from '../admin/Reviews';

const mock = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn(), auth: { onAuthStateChange: vi.fn() } }));
vi.mock('@/lib/supabase', () => ({ supabase: mock }));
vi.mock('next/link', () => ({ default: ({ children, ...props }: any) => <a {...props}>{children}</a> }));
const session = { access_token: 'customer-token', user: { id: 'customer' } };
beforeEach(() => {
  mock.from.mockClear();
  mock.auth.onAuthStateChange.mockImplementation(callback => {
    callback('INITIAL_SESSION', session);
    return { data: { subscription: { unsubscribe: vi.fn() } } };
  });
  vi.stubGlobal('fetch', vi.fn(async () => ({ status: 200, ok: true })));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('shows login to guests without fetching reviews or showing a posting form', async () => {
  mock.auth.onAuthStateChange.mockImplementation(callback => {
    callback('INITIAL_SESSION', null);
    return { data: { subscription: { unsubscribe: vi.fn() } } };
  });
  const { unmount } = render(<CustomerReviews />);
  expect(await screen.findByText('レビューを読むにはログインしてください。')).toBeTruthy();
  expect(screen.queryByRole('link', { name: 'レビューを書く' })).toBeNull();
  unmount();
  const embedded = render(<CustomerReviews category="rice-set" />);
  expect((await screen.findByRole('link', { name: 'ログインしてレビューを見る' })).getAttribute('href')).toBe('/reviews');
  embedded.unmount();
  render(<ReviewForm />);
  expect(await screen.findByText(/購入時のアカウントでログインしてください/)).toBeTruthy();
  expect(screen.queryByLabelText(/メッセージ/)).toBeNull();
  expect(mock.from).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it('lets members without purchases read, blocks the direct form, and clears reviews when they sign out', async () => {
  let onAuthChange!: (event: string, value: typeof session | null) => void;
  mock.auth.onAuthStateChange.mockImplementation(callback => {
    onAuthChange = callback;
    callback('INITIAL_SESSION', session);
    return { data: { subscription: { unsubscribe: vi.fn() } } };
  });
  const row = { id: 'post', name: '購入者', date: '2026-12-08', category: 'その他', comment: '会員向けの口コミ' };
  const query = { select: () => query, eq: () => query, order: () => query, range: async () => ({ data: [row] }) };
  mock.from.mockReturnValue(query);
  vi.stubGlobal('fetch', vi.fn(async () => ({ status: 403, ok: false })));
  const { unmount } = render(<CustomerReviews />);
  expect(await screen.findByText(row.comment)).toBeTruthy();
  expect(screen.queryByRole('link', { name: 'レビューを書く' })).toBeNull();
  act(() => onAuthChange('SIGNED_OUT', null));
  expect(screen.queryByText(row.comment)).toBeNull();
  unmount();
  render(<ReviewForm />);
  expect(await screen.findByText(/レビューを投稿できるのは、購入履歴のあるお客様/)).toBeTruthy();
  expect(screen.queryByLabelText(/メッセージ/)).toBeNull();
});

it('publishes an anonymous review from the form, filters it, then removes only the confirmed selection', async () => {
  const rows = [{ id: 'old', category: 'その他', name: '既存', comment: '以前の投稿', rating: 5, date: '2026-11-01', status: 'published' }];
  mock.from.mockImplementation(() => {
    const filters: Record<string, string> = {};
    const q = { select: () => q, order: () => q, eq: (key: string, value: string) => { filters[key] = value; return q; },
      range: async (first: number, last: number) => {
        const matches = rows.filter(row => Object.entries(filters).every(([key, value]) => (row as any)[key] === value));
        return { data: matches.slice(first, last + 1), count: matches.length, error: null };
      } };
    return q;
  });
  mock.rpc.mockImplementation(async (_: string, args: { review_ids: string[] }) => {
    for (const id of args.review_ids) rows.splice(rows.findIndex(row => row.id === id), 1);
    return { error: null };
  });
  vi.stubGlobal('fetch', vi.fn(async (url, options) => {
    expect(url).toBe('/api/reviews');
    expect(options.headers.Authorization).toBe('Bearer customer-token');
    if (options.method !== 'POST') return { ok: true };
    const data = options.body as FormData;
    expect(data.get('name')).toBe('');
    rows.push({ id: String(data.get('id')), category: String(data.get('category')), comment: String(data.get('comment')),
      name: '匿名', date: '2026-12-08', status: 'published', rating: null as any });
    return { ok: true };
  }));
  const form = render(<ReviewForm />);
  fireEvent.change(await screen.findByLabelText(/カテゴリー/), { target: { value: '亀の尾' } });
  fireEvent.change(screen.getByLabelText(/メッセージ/), { target: { value: '香りのよいお米' } });
  fireEvent.click(screen.getByRole('button', { name: 'レビューを公開する' }));
  expect((await screen.findByRole('link', { name: 'レビューを見る' })).getAttribute('href')).toBe('/reviews');
  form.unmount();
  const list = render(<CustomerReviews />);
  await screen.findByText('香りのよいお米');
  expect((await screen.findAllByRole('link', { name: 'レビューを書く' })).every(link => link.getAttribute('href') === '/reviews/new')).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '亀の尾' }));
  await screen.findByText('匿名 さま');
  expect(screen.queryByText('以前の投稿')).toBeNull();
  list.unmount();
  const admin = render(<AdminReviews />);
  const selected = await screen.findByLabelText('匿名のレビューを選択');
  fireEvent.click(selected);
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  fireEvent.click(screen.getByRole('button', { name: '削除（1件）' }));
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('1件'));
  expect(rows).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', { name: '削除（1件）' }));
  await waitFor(() => expect(screen.queryByText('香りのよいお米')).toBeNull());
  admin.unmount();
  render(<CustomerReviews />);
  await screen.findByText('以前の投稿');
  expect(screen.queryByText('香りのよいお米')).toBeNull();
});

it('represents each variety on the trial set and fills unused places with the latest published rice reviews', async () => {
  const rows = [
    ['newest','コシヒカリ','published'], ['second','コシヒカリ','published'], ['third','コシヒカリ','published'],
    ['unrelated','その他','published'], ['draft','にこまる','draft'], ['kame','亀の尾','published'], ['niko','にこまる','published'],
  ].map(([id,category,status], i) => ({id,category,status,date:'2026-12-08',created_at:new Date(1800000000000-i*1000).toISOString(),comment:id}));
  mock.from.mockImplementation(() => {
    const filters: Record<string,string> = {};
    const q = {
      select: () => q, order: () => q,
      eq: (key: string, value: string) => { filters[key] = value; return q; },
      range: async (start: number, end: number) => ({data:rows.filter(row => row.status===filters.status && row.category===filters.category).slice(start,end+1)}),
    };
    return q;
  });
  const list = render(<CustomerReviews category="rice-set" />);
  await screen.findByText('niko');
  expect(screen.getAllByRole('listitem').map(li => li.querySelector('[data-review-comment]')?.textContent)).toEqual(['newest','kame','niko']);
  list.unmount();
  rows.pop();
  render(<CustomerReviews category="rice-set" />);
  await screen.findByText('second');
  expect(screen.getAllByRole('listitem').map(li => li.querySelector('[data-review-comment]')?.textContent)).toEqual(['newest','second','kame']);
  expect(screen.getByRole('link', { name: 'すべてのレビューを見る' }).getAttribute('href')).toBe('/reviews');
});
