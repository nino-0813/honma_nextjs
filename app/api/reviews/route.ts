import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { reviewFields } from '@/lib/reviews';

export const dynamic = 'force-dynamic';

function reviewError(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

async function checkPurchase(request: Request) {
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token) return { error: reviewError('レビューを投稿するにはログインしてください。', 401) };
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return { error: reviewError('レビューの受付を準備中です。', 503) };
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: auth, error: authError } = await db.auth.getUser(token);
  if (authError || !auth.user || auth.user.is_anonymous) {
    return { error: reviewError('レビューを投稿するにはログインしてください。', 401) };
  }
  const { data: eligible, error } = await db.rpc('can_write_customer_review', { customer_id: auth.user.id });
  if (error) return { error: reviewError('購入履歴を確認できませんでした。', 503) };
  if (eligible !== true) return { error: reviewError('レビューを投稿できるのは、購入履歴のあるお客様です。', 403) };
  return { db };
}

export async function GET(request: Request) {
  const { error } = await checkPurchase(request);
  return error ?? NextResponse.json({ eligible: true }, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(request: Request) {
  const { db, error: accessError } = await checkPurchase(request);
  if (accessError) return accessError;
  const form = await request.formData();
  const id = String(form.get('id') || '');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id))
    return NextResponse.json({ error: '投稿をやり直してください。' }, { status: 400 });
  let fields;
  try { fields = reviewFields(form.get('name'), form.get('category'), form.get('comment')); }
  catch (error) { return NextResponse.json({ error: (error as Error).message }, { status: 400 }); }
  const product = String(form.get('product') || '').trim();
  let product_name: string | null = null;
  if (product) {
    const { data, error } = await db.from('products').select('title').eq('title', product).eq('status', 'active').limit(1);
    if (error) return NextResponse.json({ error: '投稿を保存できませんでした。' }, { status: 503 });
    if (!data?.length) return NextResponse.json({ error: '購入した商品を選び直してください。' }, { status: 400 });
    product_name = product;
  }
  const bucket = db.storage.from('review-images');
  const photos = form.getAll('image');
  let path: string | undefined;
  let images: string[] = [];
  if (photos.length) {
    const photo = photos[0];
    if (photos.length !== 1 || typeof photo === 'string' || photo.type !== 'image/jpeg')
      return NextResponse.json({ error: '画像を1枚選んでください。' }, { status: 400 });
    const bytes = new Uint8Array(await photo.arrayBuffer());
    if (bytes[0] !== 255 || bytes[1] !== 216 || bytes[2] !== 255)
      return NextResponse.json({ error: '画像を読み込めませんでした。' }, { status: 400 });
    path = randomUUID() + '.jpg';
    const { error } = await bucket.upload(path, bytes, { contentType: 'image/jpeg' });
    if (error) return NextResponse.json({ error: '画像を保存できませんでした。' }, { status: 503 });
    images = ['review-images/' + path];
  }
  const { error } = await db.from('reviews').insert({ id, ...fields, images, product_name });
  if (error) {
    // Only a definite database rejection proves the uploaded file is unused.
    if (path && /^[0-9A-Z]{5}$/.test(error.code)) await bucket.remove([path]);
    if (error.code !== '23505') return NextResponse.json({ error: '投稿を保存できませんでした。' }, { status: 503 });
  }
  return NextResponse.json({ ok: true });
}
