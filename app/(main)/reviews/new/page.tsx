'use client';

import Link from 'next/link';
import React, { FormEvent, useRef, useState } from 'react';
import { reviewCategories } from '@/lib/reviews';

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

export default function ReviewForm() {
  const requestId = useRef('');
  const [busy, setBusy] = useState(false);
  const [posted, setPosted] = useState(false);
  const [error, setError] = useState('');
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
      const response = await fetch('/api/reviews', { method: 'POST', body: data });
      if (!response.ok) throw new Error((await response.json()).error);
      setPosted(true);
    } catch (cause) { setError(cause instanceof Error ? cause.message : '投稿できませんでした。'); }
    finally { setBusy(false); }
  }
  return <main className="mx-auto max-w-xl space-y-6 px-5 pb-20 pt-32"><h1 className="text-2xl font-semibold">レビューを書く</h1>
    {posted ? <div role="status"><p>ご投稿ありがとうございます。レビューを公開しました。</p><Link href="/reviews" className="mt-4 inline-block underline">レビューを見る</Link></div> :
      <form onSubmit={submit} className="space-y-5">
        <label className="block">ニックネーム（任意）<input name="name" className={field} placeholder="未入力の場合は匿名" /></label>
        <label className="block">カテゴリー（必須）<select name="category" required defaultValue="" className={field}>
          <option value="" disabled>選んでください</option>{reviewCategories.map(value => <option key={value}>{value}</option>)}</select></label>
        <label className="block">メッセージ（必須）<textarea name="comment" required rows={5} className={field} /></label>
        <label className="block">画像（任意・1枚）<input name="image" type="file" accept="image/*" className="mt-2 block w-full" /></label>
        {error && <p role="alert" className="text-red-700">{error}</p>}
        <button disabled={busy} className="rounded bg-primary px-6 py-3 text-white disabled:opacity-50">{busy ? '投稿中…' : 'レビューを公開する'}</button>
      </form>}</main>;
}
