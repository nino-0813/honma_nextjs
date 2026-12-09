'use client';

import Link from 'next/link';
import React, { FormEvent, useEffect, useRef, useState } from 'react';
import { productReviewCategory, reviewCategories } from '@/lib/reviews';
import { supabase } from '@/lib/supabase';
import { useReviewPermission, useReviewSession } from '@/hooks/useReviewAccess';
import ReviewLogin from '@/components/ReviewLogin';

type ProductOption = { title: string; subcategory?: string; subcategories?: string[] };

// Send a display-sized raster so original camera photos fit the hosting request limit.
async function preparePhoto(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1800 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('画像を読み込めませんでした。');
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob =>
      blob ? resolve(blob) : reject(new Error('画像を変換できませんでした。')), 'image/jpeg', 0.8));
  } finally { bitmap.close(); }
}

export default function NewReviewPage() {
  const session = useReviewSession();
  const permission = useReviewPermission(session ?? undefined);
  return <main className="mx-auto max-w-xl space-y-6 px-5 pb-20 pt-32">
    {session === null || permission === 'login-required' ? <ReviewLogin posting /> : <>
      <h1 className="text-2xl font-semibold">レビューを書く</h1>
      {permission === 'allowed' && session ? <ReviewForm key={session.user.id} accessToken={session.access_token} /> :
        permission === 'purchase-required' ? <>
          <p>レビューを投稿できるのは、購入履歴のあるお客様です。購入時のアカウントでログインしているかご確認ください。</p>
          <Link href="/reviews" className="inline-block underline">レビューを見る</Link>
        </> : permission === 'error' ? <p role="alert">購入履歴を確認できませんでした。時間をおいてページを開き直してください。</p> :
          <p role="status">購入履歴を確認中…</p>}
    </>}
  </main>;
}

function ReviewForm({ accessToken }: { accessToken: string }) {
  const requestId = useRef('');
  const [busy, setBusy] = useState(false);
  const [posted, setPosted] = useState(false);
  const [error, setError] = useState('');
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [category, setCategory] = useState('');
  useEffect(() => {
    if (!supabase) return;
    let live = true;
    (async () => {
      const { data } = await supabase!.from('products').select('title,subcategory,subcategories')
        .eq('status', 'active').eq('is_active', true).eq('is_visible', true).order('display_order', { ascending: true });
      if (live && Array.isArray(data)) setProducts(data);
    })().catch(() => {});
    return () => { live = false; };
  }, []);
  function chooseProduct(title: string) {
    const product = products.find(item => item.title === title);
    if (product) setCategory(productReviewCategory(product));
  }
  const field = 'mt-1 block w-full rounded border border-gray-300 bg-white p-3';
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    setBusy(true); setError('');
    try {
      requestId.current ||= crypto.randomUUID();
      data.set('id', requestId.current);
      const photo = data.get('image');
      if (photo instanceof File && photo.size) data.set('image', await preparePhoto(photo), 'photo.jpg');
      else data.delete('image');
      const response = await fetch('/api/reviews', {
        method: 'POST', headers: { Authorization: `Bearer ${accessToken}` }, body: data,
      });
      if (!response.ok) throw new Error((await response.json()).error);
      setPosted(true);
    } catch (cause) { setError(cause instanceof Error ? cause.message : '投稿できませんでした。'); }
    finally { setBusy(false); }
  }
  return <>
    {posted ? <div role="status"><p>ご投稿ありがとうございます。レビューを公開しました。</p><Link href="/reviews" className="mt-4 inline-block underline">レビューを見る</Link></div> :
      <form onSubmit={submit} className="space-y-5">
        <label className="block">ニックネーム（任意）<input name="name" className={field} placeholder="未入力の場合は匿名" /></label>
        {products.length > 0 && <label className="block">購入した商品（任意）<select name="product" defaultValue="" onChange={event => chooseProduct(event.target.value)} className={field}>
          <option value="">選ばない</option>{products.map(product => <option key={product.title}>{product.title}</option>)}</select></label>}
        <label className="block">カテゴリー（必須）<select name="category" required value={category} onChange={event => setCategory(event.target.value)} className={field}>
          <option value="" disabled>選んでください</option>{reviewCategories.map(value => <option key={value}>{value}</option>)}</select></label>
        <label className="block">メッセージ（必須）<textarea name="comment" required rows={5} className={field} /></label>
        <label className="block">画像（任意・1枚）<input name="image" type="file" accept="image/*" className="mt-2 block w-full" /></label>
        {error && <p role="alert" className="text-red-700">{error}</p>}
        <button disabled={busy} className="rounded-full bg-yuunagi px-9 py-3 text-sm font-medium text-white transition-colors hover:bg-yuunagi-ink disabled:opacity-50">{busy ? '投稿中…' : 'レビューを公開する'}</button>
      </form>}</>;
}
