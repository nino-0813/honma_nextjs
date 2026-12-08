// 管理者用: 発送通知メール（Brevoテンプレート #2）を手動送信するAPI
// 管理画面で商品明細ごとの伝票番号を保存した際、または伝票番号CSVインポート時に呼ばれる
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { sendBrevoEmail } from '@/lib/brevo';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function getEnv(name: string): string | undefined {
  return process.env[name];
}

function getSupabaseAdmin() {
  const url = getEnv('SUPABASE_URL') || getEnv('NEXT_PUBLIC_SUPABASE_URL');
  const serviceKey = getEnv('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceKey) return null;
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function isAdminUser(supabaseAdmin: ReturnType<typeof getSupabaseAdmin>, accessToken: string) {
  if (!supabaseAdmin) return null;
  const { data, error } = await supabaseAdmin.auth.getUser(accessToken);
  if (error || !data?.user) return null;
  const { data: profile } = await supabaseAdmin
    .from('profiles')
    .select('is_admin')
    .eq('id', data.user.id)
    .maybeSingle();
  if (!profile?.is_admin) return null;
  return data.user;
}

const SHIPPING_TEMPLATE_ID = Number(getEnv('BREVO_SHIPPING_TEMPLATE_ID') || 2); // 発送メール（お客様向け）
const numJa = (n: number) => Number(n || 0).toLocaleString('ja-JP');

export async function POST(request: Request) {
  try {
    const supabaseAdmin = getSupabaseAdmin();
    if (!supabaseAdmin) {
      return NextResponse.json({ error: 'Supabaseが設定されていません' }, { status: 500 });
    }

    const authHeader = request.headers.get('authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      return NextResponse.json({ error: '認証トークンがありません' }, { status: 401 });
    }
    const accessToken = authHeader.slice('Bearer '.length).trim();
    const adminUser = await isAdminUser(supabaseAdmin, accessToken);
    if (!adminUser) {
      return NextResponse.json({ error: '管理者権限がありません' }, { status: 403 });
    }

    const body = (await request.json()) as { orderItemId?: string };
    const orderItemId = body?.orderItemId;
    if (!orderItemId) {
      return NextResponse.json({ error: 'orderItemIdが必要です' }, { status: 400 });
    }

    const { data: orderItem, error: itemErr } = await supabaseAdmin
      .from('order_items')
      .select('product_title, quantity, variant, selected_options, shipping_carrier, tracking_number, orders(*)')
      .eq('id', orderItemId)
      .maybeSingle();
    if (itemErr) throw itemErr;
    if (!orderItem) {
      return NextResponse.json({ error: '商品明細が見つかりません' }, { status: 404 });
    }

    const order = (orderItem as any).orders;
    if (!order) {
      return NextResponse.json({ error: '注文が見つかりません' }, { status: 404 });
    }
    if (!order.email) {
      return NextResponse.json({ error: 'この注文にはメールアドレスが登録されていません' }, { status: 400 });
    }

    const customerName = `${order.last_name ?? ''}${order.first_name ? ` ${order.first_name}` : ''}`.trim() || 'お客様';

    const optionsLabel = (it: any): string => {
      if (it.variant) return `（${it.variant}）`;
      const opts = it.selected_options;
      if (opts && typeof opts === 'object') {
        const parts = Object.values(opts).filter(Boolean);
        if (parts.length) return `（${parts.join(' / ')}）`;
      }
      return '';
    };

    const items = [
      {
        product_name: `${orderItem.product_title ?? '商品'}${optionsLabel(orderItem)}`,
        quantity: Number(orderItem.quantity || 0),
      },
    ];

    let invitation = false;
    if (Number(process.env.BREVO_REVIEW_TEMPLATE_ID) > 0) {
      const prepared = await supabaseAdmin.rpc('prepare_review_invitation', { item: orderItemId });
      if (prepared.error) throw new Error('レビュー依頼の予約を準備できませんでした。発送通知を再試行してください。');
      invitation = prepared.data === true;
    }

    const result = await sendBrevoEmail({
      to: [{ email: order.email, name: customerName }],
      templateId: SHIPPING_TEMPLATE_ID,
      params: {
        name: customerName,
        order_number: order.order_number || order.id,
        shipping_company: orderItem.shipping_carrier || '',
        shipping_number: orderItem.tracking_number || '',
        items,
        subtotal: numJa(order.subtotal),
        shipping_cost: numJa(order.shipping_cost),
        total: numJa(order.total),
      },
    });

    if (invitation) {
      const { error } = await supabaseAdmin.from('review_invitations').update({ notified_at: new Date().toISOString() })
        .eq('order_id', order.id).is('notified_at', null);
      if (error) {
        console.error('Shipping notification delivered; review invitation needs reconciliation', order.id);
        return NextResponse.json({ ok: true, messageId: result.messageId, warning: '発送通知は送信済みです。レビュー依頼の予約状況を確認してください。' });
      }
    }
    return NextResponse.json({ ok: true, messageId: result.messageId });
  } catch (error: any) {
    console.error('[ShippingMail] send failed:', error);
    return NextResponse.json({ error: error?.message || '発送メールの送信に失敗しました' }, { status: 500 });
  }
}
