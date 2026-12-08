'use client';

import Link from 'next/link';
import React, { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { riceReviewCategories, reviewCategories, type ReviewCategory } from '@/lib/reviews';

type Review = { id: string; category: string; name: string; comment: string; images: string[] | null; date: string; created_at: string };
const pageSize = 20;

function newestFirst(a: Review, b: Review) {
  return b.date.localeCompare(a.date) || Date.parse(b.created_at) - Date.parse(a.created_at) || b.id.localeCompare(a.id);
}

export default function CustomerReviews({ category }: { category?: ReviewCategory | 'rice-set' }) {
  const [filter, setFilter] = useState<ReviewCategory | 'すべて'>('すべて');
  const [page, setPage] = useState(0);
  const [result, setResult] = useState<{ rows: Review[]; more: boolean } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    setResult(null);
    setFailed(false);
    async function read() {
      const client = supabase;
      if (!client) throw new Error();
      async function fetchRows(selected: ReviewCategory | 'すべて', start: number, end: number): Promise<Review[]> {
        let query = client!.from('reviews').select('id,category,name,comment,images,date,created_at').eq('status', 'published');
        if (selected !== 'すべて') query = query.eq('category', selected);
        const { data, error } = await query.order('date', { ascending: false }).order('created_at', { ascending: false })
          .order('id', { ascending: false }).range(start, end);
        if (error) throw error;
        return data || [];
      }
      if (category === 'rice-set') {
        const groups = await Promise.all(riceReviewCategories.map(variety => fetchRows(variety, 0, 2)));
        const represented = groups.filter(group => group.length).map(group => group[0]);
        const others = groups.flatMap(group => group.slice(1)).sort(newestFirst);
        const rows = [...represented, ...others.slice(0, 3 - represented.length)].sort(newestFirst);
        if (live) setResult({ rows, more: false });
        return;
      }
      const start = category ? 0 : page * pageSize;
      const rows = await fetchRows(category ?? filter, start, category ? 2 : start + pageSize);
      if (live) setResult({ rows: rows.slice(0, category ? 3 : pageSize), more: !category && rows.length > pageSize });
    }
    read().catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [category, filter, page]);

  return <section aria-label="お客様のレビュー" className="my-8 space-y-5">
    {category ? <h2 className="text-lg font-semibold">{category === 'rice-set' ? '3品種のお客様レビュー' : 'お客様のレビュー'}</h2> : <>
      <div className="flex flex-wrap items-center justify-between gap-4"><h1 className="text-2xl font-semibold">お客様のレビュー</h1>
        <Link href="/reviews/new" className="rounded bg-primary px-5 py-3 text-sm text-white">レビューを書く</Link></div>
      <div className="flex flex-wrap gap-2">{(['すべて', ...reviewCategories] as const).map(value =>
        <button key={value} type="button" aria-pressed={value === filter} onClick={() => { setFilter(value); setPage(0); }}
          className={`rounded-full border px-4 py-2 text-sm ${value === filter ? 'bg-primary text-white' : 'bg-white'}`}>{value}</button>)}</div>
    </>}
    {failed ? <p role="alert">レビューを読み込めませんでした。</p> : !result ? <p role="status">読み込み中…</p> :
      result.rows.length === 0 ? <p className="text-sm text-gray-600">このカテゴリーにはまだレビューがありません。</p> :
      <ul className="divide-y border-y">{result.rows.map(row => <li key={row.id} className="space-y-2 py-4">
        <p className="text-sm"><strong>{row.name}</strong> <span className="text-gray-600">{row.category} · {row.date}</span></p>
        <p className="whitespace-pre-wrap break-words">{row.comment}</p>
        {(row.images || []).map(url => <img key={url} src={url} alt="レビューの投稿画像" loading="lazy" className="max-h-64 max-w-full rounded object-contain" />)}
      </li>)}</ul>}
    {category ? <Link href="/reviews" className="inline-block text-sm underline">すべてのレビューを見る</Link> :
      <div className="flex gap-5">{page > 0 && <button onClick={() => setPage(page - 1)}>前のページ</button>}
        {result?.more && <button onClick={() => setPage(page + 1)}>次のページ</button>}</div>}
  </section>;
}
