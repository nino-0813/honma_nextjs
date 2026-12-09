'use client';

import Link from 'next/link';
import React, { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { riceReviewCategories, reviewCategories, type ReviewCategory } from '@/lib/reviews';
import { useReviewPermission, useReviewSession } from '@/hooks/useReviewAccess';
import ReviewLogin from '@/components/ReviewLogin';
import ReviewImage from '@/components/ReviewImage';

type Review = {
  id: string; category: string; name: string; comment: string; images: string[] | null;
  date: string; created_at: string; product_name?: string | null; helpful_count?: number;
};
type Filter = ReviewCategory | 'すべて';
type Sort = 'new' | 'helpful' | 'photo';
const pageSize = 20;
const filters = ['すべて', ...reviewCategories] as const;
const baseColumns = 'id,category,name,comment,images,date,created_at,product_name';
const votedKey = 'ikevege-review-helpful';

const tagColors: Record<string, string> = {
  コシヒカリ: 'bg-hekishoku-soft text-hekishoku-deep',
  亀の尾: 'bg-yuunagi-soft text-yuunagi-ink',
  にこまる: 'bg-[#F3ECDD] text-[#7a5a1c]',
};

// 「役に立った」の列はマイグレーション適用後にだけ存在する。未適用のあいだは機能を隠す。
let helpfulColumn: boolean | undefined;

function newestFirst(a: Review, b: Review) {
  return b.date.localeCompare(a.date) || Date.parse(b.created_at) - Date.parse(a.created_at) || b.id.localeCompare(a.id);
}

function readVoted(): string[] {
  try { return JSON.parse(localStorage.getItem(votedKey) || '[]'); } catch { return []; }
}

function ReviewRow({ row, productImage, helpful, voted, onHelpful }: {
  row: Review; productImage?: string; helpful: boolean; voted: boolean; onHelpful: (id: string) => void;
}) {
  const images = row.images || [];
  const name = row.name || '匿名';
  return <li className="border-b border-[#e6e3da] py-7">
    <div className="flex items-center justify-between gap-4">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
        <span aria-hidden="true" className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#F6F4EE]">{name.slice(0, 1)}</span>
        <span>{name} さま</span>
        <span className={`rounded-full px-2.5 py-0.5 text-xs ${tagColors[row.category] || 'bg-dim'}`}>{row.category}</span>
      </div>
      <time dateTime={row.date} className="shrink-0 text-xs">{row.date.replaceAll('-', '.')}</time>
    </div>
    <p data-review-comment className="mt-4 whitespace-pre-wrap break-words">{row.comment}</p>
    {images.length > 0 && <div className="mt-4 flex flex-wrap gap-2">{images.map(url =>
      <ReviewImage key={url} src={url} alt="レビューの投稿画像" loading="lazy" className="h-24 w-24 rounded-lg object-cover sm:h-26 sm:w-26" />)}</div>}
    {row.product_name && <p className="mt-4 flex items-center gap-2 text-sm">
      {productImage && <img src={productImage} alt="" className="h-8 w-8 rounded-md object-cover" />}
      商品：{row.product_name}</p>}
    {helpful && <button type="button" aria-pressed={voted} disabled={voted} onClick={() => onHelpful(row.id)}
      className={`mt-4 inline-flex items-center gap-2 rounded-full border px-4 py-1.5 text-sm transition-colors ${voted ? 'border-yuunagi bg-yuunagi-soft text-yuunagi-ink' : 'border-[#dcd8cc] hover:border-yuunagi'}`}>
      <span aria-hidden="true">👍</span>役に立った<span className="border-l border-current/30 pl-2">{row.helpful_count ?? 0}</span>
    </button>}
  </li>;
}

function Chip({ on, children, onClick }: { on: boolean; children: React.ReactNode; onClick: () => void }) {
  return <button type="button" aria-pressed={on} onClick={onClick}
    className={`inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-full px-2 text-[14px] leading-5 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-hekishoku-deep sm:px-3 ${on
      ? 'bg-hekishoku-soft font-semibold text-hekishoku-deep'
      : 'text-[#57534c] hover:bg-dim hover:text-hekishoku-deep'}`}>
    {children}
  </button>;
}

type ReviewsProps = { category?: ReviewCategory | 'rice-set' };

export default function CustomerReviews({ category }: ReviewsProps) {
  const session = useReviewSession();
  const canWrite = useReviewPermission(category ? undefined : session ?? undefined) === 'allowed';
  if (session === undefined) return category ? null : <p role="status">読み込み中…</p>;
  if (!session) {
    return category ? <section aria-label="お客様のレビュー" className="my-8 space-y-3">
      <h2>{category === 'rice-set' ? '3品種のお客様レビュー' : 'お客様のレビュー'}</h2>
      <Link href="/reviews" className="inline-block text-sm underline">ログインしてレビューを見る</Link>
    </section> : <ReviewLogin />;
  }
  return <ReviewList key={session.user.id} category={category} canWrite={canWrite} />;
}

function ReviewList({ category, canWrite }: ReviewsProps & { canWrite: boolean }) {
  const [filter, setFilter] = useState<Filter>('すべて');
  const [sort, setSort] = useState<Sort>('new');
  const [page, setPage] = useState(0);
  const [result, setResult] = useState<{ rows: Review[]; more: boolean } | null>(null);
  const [total, setTotal] = useState<number>();
  const [productImages, setProductImages] = useState<Record<string, string>>({});
  const [helpful, setHelpful] = useState(false);
  const [voted, setVoted] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);

  useEffect(() => { setVoted(readVoted()); }, []);

  useEffect(() => {
    if (!supabase) return;
    const client = supabase;
    let live = true;
    (async () => {
      const { data } = await client.from('products').select('title,image,images').eq('status', 'active');
      if (!live || !Array.isArray(data)) return;
      setProductImages(Object.fromEntries(data.map((p: { title: string; image?: string; images?: string[] }) =>
        [p.title, p.images?.[0] || p.image || ''])));
    })().catch(() => {});
    if (!category) (async () => {
      const { count } = await client.from('reviews').select('id', { count: 'exact', head: true }).eq('status', 'published');
      if (live && typeof count === 'number') setTotal(count);
    })().catch(() => {});
    return () => { live = false; };
  }, [category]);

  useEffect(() => {
    let live = true;
    if (page === 0) setResult(null);
    setFailed(false);
    async function read() {
      const client = supabase;
      if (!client) throw new Error();
      async function fetchRows(selected: Filter, start: number, end: number, order: Sort = 'new'): Promise<Review[]> {
        const withHelpful = helpfulColumn !== false;
        let query = client!.from('reviews').select(withHelpful ? `${baseColumns},helpful_count` : baseColumns).eq('status', 'published');
        if (selected !== 'すべて') query = query.eq('category', selected);
        if (order === 'photo') query = query.filter('images', 'neq', '{}');
        if (order === 'helpful' && withHelpful) query = query.order('helpful_count', { ascending: false });
        const { data, error } = await query.order('date', { ascending: false }).order('created_at', { ascending: false })
          .order('id', { ascending: false }).range(start, end);
        if (error?.code === '42703' && withHelpful) { helpfulColumn = false; return fetchRows(selected, start, end, order); }
        if (error) throw error;
        if (withHelpful) helpfulColumn = true;
        return (data || []) as unknown as Review[];
      }
      if (category === 'rice-set') {
        const groups = await Promise.all(riceReviewCategories.map(variety => fetchRows(variety, 0, 2)));
        const represented = groups.filter(group => group.length).map(group => group[0]);
        const others = groups.flatMap(group => group.slice(1)).sort(newestFirst);
        const rows = [...represented, ...others.slice(0, 3 - represented.length)].sort(newestFirst);
        if (live) { setHelpful(helpfulColumn === true); setResult({ rows, more: false }); }
        return;
      }
      const start = category ? 0 : page * pageSize;
      const rows = await fetchRows(category ?? filter, start, category ? 2 : start + pageSize, sort);
      const shown = rows.slice(0, category ? 3 : pageSize);
      if (live) {
        setHelpful(helpfulColumn === true);
        setResult(previous => ({
          rows: page > 0 && previous ? [...previous.rows, ...shown] : shown,
          more: !category && rows.length > pageSize,
        }));
      }
    }
    read().catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [category, filter, sort, page]);

  async function markHelpful(id: string) {
    if (!supabase || voted.includes(id)) return;
    const next = [...voted, id];
    setVoted(next);
    try { localStorage.setItem(votedKey, JSON.stringify(next)); } catch {}
    const { data, error } = await supabase.rpc('mark_review_helpful', { review_id: id });
    if (error || typeof data !== 'number') {
      // 加算できなかったときは押した記録を残さず、もう一度押せるようにする。
      setVoted(current => {
        const rest = current.filter(item => item !== id);
        try { localStorage.setItem(votedKey, JSON.stringify(rest)); } catch {}
        return rest;
      });
      return;
    }
    setResult(previous => previous && { ...previous, rows: previous.rows.map(row => row.id === id ? { ...row, helpful_count: data } : row) });
  }

  const list = failed ? <p role="alert">レビューを読み込めませんでした。</p> : !result ? <p role="status">読み込み中…</p> :
    result.rows.length === 0 ? <p className="py-7 text-sm">条件に合うレビューはまだありません。</p> :
    <ul>{result.rows.map(row =>
      <ReviewRow key={row.id} row={row} productImage={row.product_name ? productImages[row.product_name] : undefined}
        helpful={helpful} voted={voted.includes(row.id)} onHelpful={markHelpful} />)}</ul>;

  if (category) return <section aria-label="お客様のレビュー" className="my-8 space-y-5">
    <h2 className="text-lg font-semibold">{category === 'rice-set' ? '3品種のお客様レビュー' : 'お客様のレビュー'}</h2>
    {list}
    <Link href="/reviews" className="inline-block text-sm underline">すべてのレビューを見る</Link>
  </section>;

  const sorts: [Sort, string][] = [['new', '新しい順'], ...(helpful ? [['helpful', '役に立った順'] as [Sort, string]] : []), ['photo', '写真付き']];
  return <section aria-label="お客様のレビュー" className="grid gap-10 md:grid-cols-[220px_1fr] md:gap-12">
    <div>
      <h1 className="text-4xl! leading-tight! font-semibold tracking-wide md:text-5xl!">Reviews</h1>
      <p className="mt-3 flex items-center gap-2.5 font-semibold">
        <span aria-hidden="true" className="inline-block h-5 w-3.5 rotate-[25deg] rounded-full bg-yuunagi" />お客様の声</p>
      <p className="mt-5 hidden text-sm md:block">佐渡のお米を召し上がった<br />皆さまから届いた声を、<br />そのままご紹介しています。</p>
      {canWrite && <Link href="/reviews/new" className="mt-6 hidden whitespace-nowrap rounded-full bg-yuunagi px-7 py-3 text-sm font-medium text-white transition-colors hover:bg-yuunagi-ink md:inline-block">レビューを書く</Link>}
    </div>
    <div className="min-w-0">
      <div className="flex items-end justify-between gap-4">
        {typeof total === 'number' ? <p><span className="text-4xl font-semibold leading-none md:text-5xl">{total}</span><span className="ml-2 text-sm">件のレビュー</span></p> : <span />}
        {canWrite && <Link href="/reviews/new" className="whitespace-nowrap rounded-full bg-yuunagi px-5 py-2.5 text-xs font-medium text-white transition-colors hover:bg-yuunagi-ink md:hidden">レビューを書く</Link>}
      </div>
      <div className="mt-5 space-y-3 border-b border-secondary pb-4 sm:space-y-1">
        <div role="group" aria-label="並び替え" className="grid gap-1 sm:grid-cols-[6rem_minmax(0,1fr)] sm:items-center">
          <span className="text-[13px] font-semibold leading-5 text-[#57534c]">並び替え</span>
          <div className="flex flex-wrap gap-y-2 sm:gap-x-1">
            {sorts.map(([value, label]) =>
              <Chip key={value} on={sort === value} onClick={() => { setSort(value); setPage(0); }}>{label}</Chip>)}
          </div>
        </div>
        <div role="group" aria-label="品種で絞り込み" className="grid gap-1 sm:grid-cols-[6rem_minmax(0,1fr)] sm:items-center">
          <span className="text-[13px] font-semibold leading-5 text-[#57534c]">品種</span>
          <div className="flex flex-wrap gap-y-2 sm:gap-x-1">
            {filters.map(value =>
              <Chip key={value} on={filter === value} onClick={() => { setFilter(value); setPage(0); }}>{value}</Chip>)}
          </div>
        </div>
      </div>
      <div className="mt-2">{list}</div>
      {result?.more && <div className="mt-8 text-center">
        <button type="button" onClick={() => setPage(page + 1)} className="rounded-full border border-primary px-10 py-3 text-sm">もっと見る</button>
      </div>}
    </div>
  </section>;
}
