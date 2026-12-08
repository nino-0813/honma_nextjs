import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { reviewFields } from '@/lib/reviews';

export async function POST(request: Request) {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return NextResponse.json({ error: 'レビューの受付を準備中です。' }, { status: 503 });
  const form = await request.formData();
  const id = String(form.get('id') || '');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id))
    return NextResponse.json({ error: '投稿をやり直してください。' }, { status: 400 });
  let fields;
  try { fields = reviewFields(form.get('name'), form.get('category'), form.get('comment')); }
  catch (error) { return NextResponse.json({ error: (error as Error).message }, { status: 400 }); }
  const db = createClient(url, key, { auth: { persistSession: false } });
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
    images = [bucket.getPublicUrl(path).data.publicUrl];
  }
  const { error } = await db.from('reviews').insert({ id, ...fields, images });
  if (error) {
    // Only a definite database rejection proves the uploaded file is unused.
    if (path && /^[0-9A-Z]{5}$/.test(error.code)) await bucket.remove([path]);
    if (error.code !== '23505') return NextResponse.json({ error: '投稿を保存できませんでした。' }, { status: 503 });
  }
  return NextResponse.json({ ok: true });
}
