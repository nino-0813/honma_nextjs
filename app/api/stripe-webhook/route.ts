import { cloneRecurringItem, mergeSubscriptionMetadata, persistSubscriptionState } from '@/lib/subscriptionSnapshots';
import { buildBillingGroups, freezeBillingGroups, createBillingGroups, quoteBillingGroupShipping } from '@/lib/deferredSubscriptionGroups';
import { scopeSubscriptionItems, subscriptionSourceOrderId, subscriptionShippingCost } from '@/lib/subscriptionScope';
// Stripe Webhook handler (Next.js App Router Route Handler)
// - Verifies Stripe signature with STRIPE_WEBHOOK_SECRET
// - Idempotent via public.stripe_webhook_events (event_id)
// - Marks orders paid/failed and decrements stock atomically via RPC

import { NextResponse } from 'next/server';
import { invoiceShipmentDate } from '@/lib/invoiceShipmentDate';
import { createClient } from '@supabase/supabase-js';
import { computeBillingCycleAnchor, intervalToMonths, computeFirstShippingDate } from '@/lib/subscriptionShipping';
import { sendBrevoEmail } from '@/lib/brevo';
import { resolveStripePaymentMethod } from '@/lib/stripePaymentMethod';
import { recordCouponUsage } from '@/lib/recordCouponUsage';
import { bankTransferDetails, sendBankTransferEmail } from '@/lib/bankTransferEmail';
import type StripeType from 'stripe';
import { SUBSCRIPTION_INTERVAL_LABELS } from '@/types';

type SubscriptionIntervalKey =
  | 'weekly'
  | 'biweekly'
  | 'monthly'
  | 'bimonthly'
  | 'quarterly'
  | 'semiannual'
  | 'annual';

const STRIPE_INTERVAL_MAP: Record<SubscriptionIntervalKey, { interval: 'day' | 'week' | 'month' | 'year'; interval_count: number }> = {
  weekly: { interval: 'week', interval_count: 1 },
  biweekly: { interval: 'week', interval_count: 2 },
  monthly: { interval: 'month', interval_count: 1 },
  bimonthly: { interval: 'month', interval_count: 2 },
  quarterly: { interval: 'month', interval_count: 3 },
  semiannual: { interval: 'month', interval_count: 6 },
  annual: { interval: 'year', interval_count: 1 },
};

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

async function postToGAS(payload: any) {
  const gasUrl = getEnv('GAS_URL');
  if (!gasUrl) {
    console.log('[GAS] GAS_URL is not set. Skipping GAS notification.');
    return;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);

  try {
    console.log('[GAS] sending order payload', {
      gasUrl,
      order_number: payload?.order_number,
      payment_status: payload?.payment_status,
      order_status: payload?.order_status,
    });

    const resp = await fetch(gasUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    const text = await resp.text().catch(() => '');
    if (!resp.ok) {
      console.error('[GAS] request failed', { status: resp.status, statusText: resp.statusText, body: text });
      return;
    }

    console.log('[GAS] request succeeded', { status: resp.status, body: text });
  } catch (err: any) {
    // MUST NOT break Stripe webhook flow
    console.error('[GAS] request error (ignored)', err?.message || err, err);
  } finally {
    clearTimeout(timeout);
  }
}

const numJa = (n: number) => Number(n || 0).toLocaleString('ja-JP');

// BrevoのテンプレートID（環境変数で上書き可能）
const ORDER_TEMPLATE_ID = Number(process.env.BREVO_ORDER_TEMPLATE_ID || 1); // 通常注文（お客様向け）
const SUBSCRIPTION_TEMPLATE_ID = Number(process.env.BREVO_SUBSCRIPTION_TEMPLATE_ID || 4); // 定期便（お客様向け）
const ADMIN_NOTIFY_TEMPLATE_ID = Number(process.env.BREVO_ADMIN_TEMPLATE_ID || 3); // 受注通知（管理者向け・通常注文）
const SUBSCRIPTION_ADMIN_TEMPLATE_ID = Number(process.env.BREVO_SUBSCRIPTION_ADMIN_TEMPLATE_ID || 7); // 受注通知_定期便（管理者向け・定期便のみ）
const BANK_TRANSFER_ORDER_TEMPLATE_ID = Number(process.env.BREVO_BANK_TRANSFER_ORDER_TEMPLATE_ID || 8); // 銀行振込受付（お客様向け）
const BANK_TRANSFER_PAID_TEMPLATE_ID = Number(process.env.BREVO_BANK_TRANSFER_PAID_TEMPLATE_ID || 9); // 銀行振込入金確認（お客様向け）
// 受注通知の宛先（管理者）
const ADMIN_NOTIFY_EMAIL = process.env.BREVO_ADMIN_EMAIL || 'info@ikevege.com';

// JSTで「YYYY年M月D日」表記
const fmtJaDate = (d: Date): string =>
  new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(d);

/**
 * 注文確認メールを送信する。
 *
 * - カード決済成功、銀行振込受付、銀行振込入金確認の各タイミングで呼び分ける。
 * - お客様向け: 通常注文はテンプレ #1、定期便（subscription_interval あり）はテンプレ #4。
 *   #4 では お届け頻度(cycle) と 発送開始日(start) を追加で差し込む。
 * - 管理者向け: 決済成功時のみテンプレ #3（受注通知）を ADMIN_NOTIFY_EMAIL へ送る。
 * - 送信失敗しても Stripe webhook 全体を止めないよう、呼び出し側で try/catch すること。
 */
async function sendOrderConfirmationEmail(
  supabaseAdmin: any,
  order: any,
  orderNumber: string,
  options: {
    customerTemplateId?: number;
    sendAdmin?: boolean;
    extraParams?: Record<string, unknown>;
    bankInstructions?: StripeType.PaymentIntent.NextAction.DisplayBankTransferInstructions;
  } = {}
): Promise<void> {
  // 明細（注文時のスナップショットが order_items に保存されている）
  const { data: items, error: itemsErr } = await supabaseAdmin
    .from('order_items')
    .select('product_id, product_title, product_price, variant, selected_options, quantity, line_total')
    .eq('order_id', order.id);
  if (itemsErr) {
    console.error('[OrderMail] failed to load order_items', itemsErr);
  }

  const customerName =
    `${order.last_name ?? ''}${order.first_name ? ` ${order.first_name}` : ''}`.trim() ||
    'お客様';

  // 配送先住所（受注通知メール #3 の {{ params.address }} 用）
  // shipping_address には都道府県・市区町村・番地が既にすべて含まれているため、shipping_city は付け足さない
  const shippingAddress =
    [
      order.shipping_postal_code ? `〒${order.shipping_postal_code}` : '',
      (order.shipping_address ?? '').trim(),
    ]
      .filter(Boolean)
      .join(' ') || '（住所未登録）';

  // バリエーション/オプション名を商品名に付与（テンプレは商品名+数量を表示）
  const optionsLabel = (it: any): string => {
    if (it.variant) return `（${it.variant}）`;
    const opts = it.selected_options;
    if (opts && typeof opts === 'object') {
      const parts = Object.values(opts).filter(Boolean);
      if (parts.length) return `（${parts.join(' / ')}）`;
    }
    return '';
  };

  const templateItems = (items || []).map((it: any) => ({
    product_name: `${it.product_title ?? '商品'}${optionsLabel(it)}`,
    quantity: Number(it.quantity || 0),
  }));

  // 全テンプレ共通の金額・明細パラメータ
  const baseParams = {
    order_number: orderNumber,
    subtotal: numJa(order.subtotal),
    shipping_cost: numJa(order.shipping_cost),
    total: numJa(order.total),
    items: templateItems,
    ...(options.extraParams || {}),
  };

  // 定期便かどうか（subscription_interval が入っていれば定期便）
  const isSubscription = Boolean(order.subscription_interval);

  // ===== お客様向けメール =====
  if (order.email) {
    try {
      let templateId = options.customerTemplateId || ORDER_TEMPLATE_ID;
      const params: Record<string, unknown> = { name: customerName, ...baseParams };

      if (isSubscription && !options.customerTemplateId) {
        templateId = SUBSCRIPTION_TEMPLATE_ID;
        // お届け頻度ラベル
        params.cycle =
          SUBSCRIPTION_INTERVAL_LABELS[order.subscription_interval as keyof typeof SUBSCRIPTION_INTERVAL_LABELS] ||
          order.subscription_interval;
        // 発送開始日（商品の初回発送オーバーライドがあれば反映）
        let firstShippingOverride: string | null = null;
        let itemStarts: {title:string;date:string}[] = [];
        try {
          const productIds = Array.from(
            new Set((items || []).map((it: any) => it.product_id).filter((v: any) => typeof v === 'string' && v.length > 0))
          );
          if (productIds.length > 0) {
            const { data: prods } = await supabaseAdmin
              .from('products')
              .select('id, first_shipping_override_date')
              .in('id', productIds);
            const overrides = (prods || [])
              .map((p: any) => (typeof p.first_shipping_override_date === 'string' ? p.first_shipping_override_date.slice(0, 10) : null))
              .filter((d: any): d is string => Boolean(d))
              .sort();
            if (overrides.length > 0) firstShippingOverride = overrides[overrides.length - 1];
            const byProduct = new Map((prods || []).map((product:any) => [product.id,product.first_shipping_override_date]));
            itemStarts = (items || []).map((item:any) => ({title:item.product_title,
              date:fmtJaDate(computeFirstShippingDate(new Date(order.created_at),byProduct.get(item.product_id) as string | null))}));
          }
        } catch (e) {
          console.warn('[OrderMail] first_shipping_override 取得失敗（15日ルールで継続）', e);
        }
        const startDate = computeFirstShippingDate(new Date(order.created_at), firstShippingOverride);
        params.start = new Set(itemStarts.map(item => item.date)).size > 1
          ? itemStarts.map(item => `${item.title}：${item.date}`).join(' ／ ')
          : fmtJaDate(startDate);
      }

      const result = options.bankInstructions ? await sendBankTransferEmail({
        email: order.email, name: customerName, orderNumber,
        total: numJa(order.total), due: String(options.extraParams?.payment_due || ''),
        instructions: options.bankInstructions, items: templateItems, templateId,
      }) : await sendBrevoEmail({
        to: [{ email: order.email, name: customerName }],
        templateId,
        params,
      });
      console.log('[OrderMail] customer mail sent', {
        templateId,
        isSubscription,
        orderNumber,
        to: order.email,
        messageId: result.messageId,
      });
    } catch (e: any) {
      if (options.bankInstructions) throw e;
      console.error('[OrderMail] customer mail failed (ignored)', e?.message || e);
    }
  } else {
    if (options.bankInstructions) throw new Error('Bank transfer order email unavailable');
    console.warn('[OrderMail] order has no email, skip customer mail', { orderId: order?.id });
  }

  // ===== 管理者向け受注通知メール（毎回） =====
  // テンプレ #3 は {{ params.name }} / {{ params.address }} を表示する
  // 定期便注文の場合はテンプレ #7（受注通知_定期便）を代わりに使う
  if (options.sendAdmin === false) return;

  try {
    const adminTemplateId = isSubscription ? SUBSCRIPTION_ADMIN_TEMPLATE_ID : ADMIN_NOTIFY_TEMPLATE_ID;
    const result = await sendBrevoEmail({
      to: [{ email: ADMIN_NOTIFY_EMAIL, name: 'イケベジ' }],
      templateId: adminTemplateId,
      params: { name: customerName, address: shippingAddress, ...baseParams },
    });
    console.log('[OrderMail] admin notify sent', {
      templateId: adminTemplateId,
      isSubscription,
      orderNumber,
      to: ADMIN_NOTIFY_EMAIL,
      messageId: result.messageId,
    });
  } catch (e: any) {
    console.error('[OrderMail] admin notify failed (ignored)', e?.message || e);
  }
}

/**
 * 初回決済成功後に Stripe Subscription を遅延作成する。
 *
 * - billing_cycle_anchor を「2回目決済日」（10日ルール）に設定
 * - trial_end を anchor と同じにして、anchor まで自動請求が走らないようにする
 * - 1回目の決済は別途完了済み（このwebhookのトリガー）
 * - default_payment_method をPaymentIntentから引き継ぐ
 * - metadata.auth_user_id を持たせ、subscription.created webhookでフォールバック可能に
 *
 * 失敗してもこのwebhookハンドラ全体は壊さない（ログのみ）。
 * 失敗時の影響: お客さんは初回分は決済済み・発送される。Subscriptionが無いので2回目以降が来ない。
 *   → 管理画面で気付いて手動で復旧する想定。
 */
async function createDeferredSubscription(
  stripe: any,
  supabaseAdmin: any,
  pi: any,
  order: any
) {
  const logCtx = { orderId: order?.id, paymentIntentId: pi?.id };
  try {
    // 1) Customer / PaymentMethod 検証
    if (!pi?.customer) {
      console.error('[DeferredSub] PI に customer がありません', logCtx);
      throw new Error('Subscription customer missing');
    }
    if (!pi?.payment_method) {
      console.error('[DeferredSub] PI に payment_method がありません', logCtx);
      throw new Error('Subscription payment method missing');
    }

    // 2) interval を決定（order.subscription_interval を優先、なければ pi.metadata.interval）
    const intervalKey = String(
      order?.subscription_interval || pi?.metadata?.interval || ''
    ) as SubscriptionIntervalKey;
    if (!STRIPE_INTERVAL_MAP[intervalKey]) {
      console.error('[DeferredSub] interval が不正', { ...logCtx, interval: intervalKey });
      throw new Error('Subscription interval invalid');
    }
    const recurring = STRIPE_INTERVAL_MAP[intervalKey];

    // 3) order_items から定期購入アイテムを取得（is_subscription=true）
    const { data: orderItems, error: itemsErr } = await supabaseAdmin
      .from('order_items')
      .select('id, product_id, product_title, product_price, quantity, is_subscription')
      .eq('order_id', order.id);
    if (itemsErr) {
      console.error('[DeferredSub] order_items 取得失敗', { ...logCtx, err: itemsErr });
      throw itemsErr;
    }
    const subItems = (orderItems || []).filter((it: any) => Boolean(it.is_subscription));
    if (subItems.length === 0) {
      console.error('[DeferredSub] 注文に定期購入アイテムがありません', logCtx);
      throw new Error('Subscription items missing');
    }

    if (intervalKey !== 'weekly' && intervalKey !== 'biweekly') {
      const { data: products, error } = await supabaseAdmin.from('products')
        .select('id, first_shipping_override_date, is_free_shipping').in('id', [...new Set(subItems.map((item: any) => item.product_id))]);
      if (error || !products) throw error || new Error('Subscription product dates unavailable');
      const groups = buildBillingGroups(subItems, products, new Date(pi.created * 1000), intervalKey, Number(order.shipping_cost || 0));
      const plan = await freezeBillingGroups(stripe, pi, groups, intervalKey, Number(order.shipping_cost || 0), () => quoteBillingGroupShipping(supabaseAdmin,order,groups,products));
      if (plan) {
        await createBillingGroups(stripe, supabaseAdmin, pi, order, plan, recurring);
        return;
      }
    }
    if (Date.now() - Number(pi.created) * 1000 > 23 * 3600000) throw new Error('初回契約の安全な作成期間を過ぎたため手動確認が必要です');

    // 4) Stripe Product / Price (recurring) を作成
    const stripeItems: any[] = [];
    for (const it of subItems) {
      const unitPrice = Math.round(Number(it.product_price || 0));
      if (unitPrice <= 0) {
        console.error('[DeferredSub] アイテム単価が無効', { ...logCtx, item: it });
        continue;
      }
      const product = await stripe.products.create({
        name: String(it.product_title || '商品').slice(0, 250),
        metadata: {
          product_id: String(it.product_id || ''),
          source: 'ikevege_subscription',
        },
      }, { idempotencyKey:`subscription-init-v1:${pi.id}:item:${it.id}` });
      stripeItems.push({
        quantity: Math.max(1, Number(it.quantity || 1)),
        price_data: {
          currency: 'jpy',
          product: product.id,
          unit_amount: unitPrice,
          recurring,
        },
      });
    }
    if (stripeItems.length === 0) {
      console.error('[DeferredSub] 有効なアイテムが0件になりました', logCtx);
      return;
    }

    // 5) 送料も毎回 recurring 請求として追加
    const shippingCost = Math.max(0, Number(order.shipping_cost || 0));
    if (shippingCost > 0) {
      const shippingProduct = await stripe.products.create({
        name: '送料',
        metadata: { product_id: '__shipping__', source: 'ikevege_subscription' },
      }, { idempotencyKey:`subscription-init-v1:${pi.id}:shipping` });
      stripeItems.push({
        quantity: 1,
        price_data: {
          currency: 'jpy',
          product: shippingProduct.id,
          unit_amount: Math.round(shippingCost),
          recurring,
        },
      });
    }

    // 6) billing_cycle_anchor を計算（2回目決済日 = JST 10日 05:00）
    //    products テーブルから first_shipping_override_date を取得して anchor 計算に反映する
    const checkoutDate = new Date((pi?.created ?? Math.floor(Date.now() / 1000)) * 1000);
    let firstShippingOverride: string | null = null;
    try {
      const productIds = Array.from(
        new Set(subItems.map((it: any) => it.product_id).filter((v: any) => typeof v === 'string' && v.length > 0))
      );
      if (productIds.length > 0) {
        const { data: prods } = await supabaseAdmin
          .from('products')
          .select('id, first_shipping_override_date')
          .in('id', productIds);
        const overrides = (prods || [])
          .map((p: any) => (typeof p.first_shipping_override_date === 'string' ? p.first_shipping_override_date.slice(0, 10) : null))
          .filter((d: any): d is string => Boolean(d));
        if (overrides.length > 0) {
          // 複数商品の場合は最も遅い日を採用
          overrides.sort();
          firstShippingOverride = overrides[overrides.length - 1];
        }
      }
    } catch (e) {
      console.warn('[DeferredSub] override 取得失敗（フォールバックして15日ルールで継続）', e);
    }
    const anchorUnix = computeBillingCycleAnchor(checkoutDate, intervalKey, firstShippingOverride);

    // 7) Subscription を作成
    //
    // ※ Stripe仕様: billing_cycle_anchor と trial_end を同時指定すると proration 必須になり
    //   proration_behavior='none' と矛盾してエラーになる。
    //   解決策: trial_end のみを指定すれば Stripe は trial_end を起点に請求サイクルを開始する。
    //   trial_end=「次の10日 05:00 JST」だと、その日から毎月10日 05:00 JST に自動請求が走る。
    const subscriptionParams: any = {
      customer: pi.customer,
      items: stripeItems,
      default_payment_method: pi.payment_method,
      metadata: {
        interval: intervalKey,
        auth_user_id: String(order.auth_user_id || ''),
        order_id: String(order.id || ''),
        first_payment_intent_id: String(pi.id || ''),
        ...(firstShippingOverride ? { first_shipping_override: firstShippingOverride } : {}),
      },
    };
    if (anchorUnix) {
      subscriptionParams.trial_end = anchorUnix;
    }

    console.log('[DeferredSub] 作成パラメータ', {
      ...logCtx,
      interval: intervalKey,
      itemsCount: stripeItems.length,
      anchorUnix,
      customer: pi.customer,
      paymentMethod: pi.payment_method,
    });

    const subscription = await stripe.subscriptions.create(subscriptionParams, { idempotencyKey:`subscription-init-v1:${pi.id}:contract` });

    // 8) orders に stripe_subscription_id を保存
    const updates: any = {
      stripe_subscription_id: subscription.id,
      stripe_customer_id: pi.customer,
      updated_at: new Date().toISOString(),
    };
    if (!order.subscription_interval) {
      updates.subscription_interval = intervalKey;
    }
    const { error: updErr } = await supabaseAdmin
      .from('orders')
      .update(updates)
      .eq('id', order.id);
    if (updErr) {
      console.error('[DeferredSub] order 更新エラー', { ...logCtx, err: updErr });
      throw updErr;
    }

    console.log('[DeferredSub] 作成成功', {
      ...logCtx,
      subscriptionId: subscription.id,
      interval: intervalKey,
      status: subscription.status,
    });
  } catch (e: any) {
    // Stripe API のエラー詳細を全部出す（type/code/raw も含む）
    console.error('[DeferredSub] 作成失敗', {
      ...logCtx,
      message: e?.message,
      type: e?.type,
      code: e?.code,
      decline_code: e?.decline_code,
      raw: e?.raw,
      stack: e?.stack,
    });
    throw e;
  }
}

/**
 * 保存袋特典を顧客単位で一生涯1回に制限し、発送準備で確認できる形に正規化する。
 * Subscription は初回決済後に作成されるため、現在の注文を除く過去履歴で判定する。
 */
async function enforceFirstSubscriptionGift(supabaseAdmin: any, order: any) {
  if (!order?.auth_user_id || !order?.id) return;
  const [{ data: priorSubscription }, { data: priorPaidOrder }] = await Promise.all([
    supabaseAdmin.from('subscriptions').select('id').eq('auth_user_id', order.auth_user_id).limit(1).maybeSingle(),
    supabaseAdmin.from('orders').select('id').eq('auth_user_id', order.auth_user_id)
      .eq('payment_status', 'paid').not('subscription_interval', 'is', null)
      .neq('id', order.id).limit(1).maybeSingle(),
  ]);
  const eligible = !priorSubscription && !priorPaidOrder;
  const { data: items, error } = await supabaseAdmin.from('order_items')
    .select('id, is_subscription, selected_options').eq('order_id', order.id);
  if (error) throw error;

  let giftAssigned = false;
  for (const item of (items || []).filter((entry: any) => Boolean(entry.is_subscription))) {
    const raw = item.selected_options;
    const options = raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...raw } : {};
    const requested = String(options.rice_keep_gift || '').startsWith('希望する');
    if (!eligible) {
      options.rice_keep_gift = '対象外（初回特典利用済み）';
    } else if (requested && !giftAssigned) {
      options.rice_keep_gift = '希望する（初回発送に1枚同梱）';
      giftAssigned = true;
    } else if (requested) {
      options.rice_keep_gift = '対象外（保存袋は1顧客につき1枚）';
    } else {
      options.rice_keep_gift = '希望しない';
    }
    const { error: updateError } = await supabaseAdmin.from('order_items')
      .update({ selected_options: options }).eq('id', item.id);
    if (updateError) throw updateError;
  }
}

/**
 * 注文に対してイベントマイルを付与する（ログインユーザーのみ）。
 *
 * - 同一 order_id に対する 'earn' 履歴があれば再付与しない（idempotent）
 * - 計算式: (subtotal + shipping_cost) × カート内最大 mile_earn_rate / 100
 * - event_miles_used が指定されている場合は先に 'use' 履歴を記録して残高を引き落とす
 * - 失敗してもwebhook全体のレスポンスは止めない（ログ出力のみ）
 */
async function grantEventMilesForOrder(supabaseAdmin: any, orderId: string) {
  try {
    const { data: order, error: orderErr } = await supabaseAdmin
      .from('orders')
      .select('id, auth_user_id, subtotal, shipping_cost, event_miles_used')
      .eq('id', orderId)
      .maybeSingle();
    if (orderErr || !order) {
      console.warn('[EventMile] order not found', orderId, orderErr);
      return;
    }
    if (!order.auth_user_id) {
      console.log('[EventMile] guest order, no miles granted', orderId);
      return;
    }

    // 多重実行ガード
    const { data: existingEarn } = await supabaseAdmin
      .from('event_mile_transactions')
      .select('id')
      .eq('order_id', orderId)
      .eq('type', 'earn')
      .maybeSingle();
    if (existingEarn) {
      console.log('[EventMile] already granted, skipping', orderId);
      return;
    }

    // 注文明細 + 商品の mile_earn_rate を集計
    const { data: items } = await supabaseAdmin
      .from('order_items')
      .select('product_id, quantity')
      .eq('order_id', orderId);
    if (!items || items.length === 0) {
      console.log('[EventMile] no order_items', orderId);
      return;
    }

    const productIds = Array.from(
      new Set(items.map((it: any) => it.product_id).filter((v: any): v is string => !!v))
    );
    let maxRate = 0;
    if (productIds.length > 0) {
      const { data: products } = await supabaseAdmin
        .from('products')
        .select('id, mile_earn_rate')
        .in('id', productIds);
      const rateById: Record<string, number> = {};
      (products || []).forEach((p: any) => {
        rateById[p.id] = Math.max(0, Math.min(100, Math.round(Number(p.mile_earn_rate ?? 0))));
      });
      for (const it of items) {
        const rate = rateById[it.product_id] ?? 0;
        if (rate > maxRate) maxRate = rate;
      }
    }

    // 現在の残高を取得
    const { data: profile } = await supabaseAdmin
      .from('profiles')
      .select('event_mile_balance')
      .eq('id', order.auth_user_id)
      .maybeSingle();
    const currentBalance = Math.max(0, Math.round(Number(profile?.event_mile_balance ?? 0)));

    // (a) 利用マイル（注文で指定されていれば残高から引き落とし）
    const milesRequested = Math.max(0, Math.round(Number(order.event_miles_used ?? 0)));
    let runningBalance = currentBalance;
    if (milesRequested > 0) {
      const actualUse = Math.min(milesRequested, runningBalance);
      if (actualUse < milesRequested) {
        console.error('[EventMile] insufficient balance for use', {
          orderId,
          milesRequested,
          currentBalance,
          actualUse,
        });
      }
      if (actualUse > 0) {
        runningBalance -= actualUse;
        await supabaseAdmin.from('event_mile_transactions').insert([
          {
            auth_user_id: order.auth_user_id,
            order_id: orderId,
            type: 'use',
            amount: -actualUse,
            balance_after: runningBalance,
            description:
              actualUse < milesRequested
                ? `イベントチケット購入で利用（残高不足のため${actualUse}マイルのみ）`
                : 'イベントチケット購入で利用',
          },
        ]);
      }
    }

    // (b) 付与マイル: (subtotal + shipping_cost) × maxRate%
    if (maxRate > 0) {
      const grossAmount = Number(order.subtotal ?? 0) + Number(order.shipping_cost ?? 0);
      const milesToGrant = grossAmount > 0 ? Math.floor((grossAmount * maxRate) / 100) : 0;
      if (milesToGrant > 0) {
        runningBalance += milesToGrant;
        await supabaseAdmin.from('event_mile_transactions').insert([
          {
            auth_user_id: order.auth_user_id,
            order_id: orderId,
            type: 'earn',
            amount: milesToGrant,
            balance_after: runningBalance,
            description: `ご注文の購入特典マイル（付与率 ${maxRate}%）`,
          },
        ]);
      }
    }

    // (c) profile残高を最終値に更新（earn/useの結果合算）
    if (runningBalance !== currentBalance) {
      const { error: balErr } = await supabaseAdmin
        .from('profiles')
        .update({ event_mile_balance: runningBalance })
        .eq('id', order.auth_user_id);
      if (balErr) {
        console.error('[EventMile] update balance error', balErr);
      } else {
        console.log('[EventMile] granted/used', {
          orderId,
          before: currentBalance,
          after: runningBalance,
          delta: runningBalance - currentBalance,
        });
      }
    }
  } catch (e: any) {
    // 失敗してもwebhook全体は壊さない
    console.error('[EventMile] grant error (ignored)', e?.message || e);
  }
}

function generateOrderNumber(now = new Date()) {
  const year = now.getFullYear().toString().slice(-2);
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  const random = Math.floor(Math.random() * 10000).toString().padStart(4, '0');
  return `ORD-${year}${month}${day}-${random}`;
}

export async function POST(request: Request) {
  const stripeSecretKey = getEnv('STRIPE_SECRET_KEY');
  const webhookSecret = getEnv('STRIPE_WEBHOOK_SECRET');
  if (!stripeSecretKey || !webhookSecret) {
    return NextResponse.json({ error: 'Stripe webhook env is missing' }, { status: 500 });
  }

  const supabaseAdmin = getSupabaseAdmin();
  if (!supabaseAdmin) {
    return NextResponse.json(
      { error: 'SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY is missing' },
      { status: 500 }
    );
  }

  const signature = request.headers.get('stripe-signature');
  if (!signature) return new NextResponse('Missing stripe-signature', { status: 400 });

  try {
    const Stripe = (await import('stripe')).default;
    const stripe = new Stripe(stripeSecretKey);

    const rawBody = await request.text();
    const event = stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);

    // Idempotency: record Stripe event id
    // NOTE:
    // - Stripe Dashboard の "Resend" は同一 event_id の再送になる。
    // - duplicate の場合でも「注文がまだ paid でないなら再処理する」。
    let isDuplicateEvent = false;
    const { error: idemErr } = await supabaseAdmin
      .from('stripe_webhook_events')
      .insert([{ event_id: event.id }]);
    if (idemErr) {
      if (String(idemErr.code) === '23505') {
        isDuplicateEvent = true;
      } else {
        console.warn('stripe_webhook_events insert error:', idemErr);
      }
    }

    if (event.type === 'payment_intent.requires_action') {
      const pi: any = event.data.object;
      if (pi?.next_action?.type !== 'display_bank_transfer_instructions') {
        return NextResponse.json({ received: true, skipped: 'not_bank_transfer' });
      }
      const { data: order, error: orderErr } = await supabaseAdmin
        .from('orders')
        .select('*')
        .eq('payment_intent_id', pi.id)
        .maybeSingle();
      if (orderErr) throw orderErr;
      if (!order) {
        try { await supabaseAdmin.from('stripe_webhook_events').delete().eq('event_id', event.id); } catch {}
        return NextResponse.json({ error: 'order_not_found' }, { status: 500 });
      }
      // A delayed requires_action event must not reopen a settled/cancelled order.
      if (['paid', 'refunded'].includes(order.payment_status) || order.order_status === 'cancelled') {
        return NextResponse.json({ received: true, skipped: 'order_no_longer_pending' });
      }
      if (!order.inventory_reserved_at) {
        const { error: reserveErr } = await supabaseAdmin.rpc('reserve_bank_transfer_order', { p_order_id: order.id });
        if (reserveErr) {
          try { await stripe.paymentIntents.cancel(pi.id); } catch (cancelErr) {
            console.error('[BankTransfer] PaymentIntent cancel failed', cancelErr);
          }
          await supabaseAdmin.from('orders').update({
            payment_status: 'failed', order_status: 'cancelled',
            notes: `[bank_transfer] inventory_reservation_failed: ${reserveErr.message}`,
            updated_at: new Date().toISOString(),
          }).eq('id', order.id);
          return NextResponse.json({ error: 'inventory_reservation_failed' }, { status: 409 });
        }
      }
      const bankOrderNumber = order.order_number || generateOrderNumber();
      const paymentDueAt = order.payment_due_at || new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      await supabaseAdmin.from('orders').update({
        order_number: bankOrderNumber,
        payment_method: 'bank_transfer', payment_status: 'pending', order_status: 'pending',
        payment_due_at: paymentDueAt,
        updated_at: new Date().toISOString(),
      }).eq('id', order.id);

      if (!isDuplicateEvent) {
        const dueDate = new Date(paymentDueAt);
        try {
          let instructions = pi.next_action.display_bank_transfer_instructions;
          const details = bankTransferDetails(instructions);
          if (!details.bank || !details.url) {
            const current = await stripe.paymentIntents.retrieve(pi.id);
            if (current.status !== 'requires_action' || current.next_action?.type !== 'display_bank_transfer_instructions') {
              throw new Error('Bank transfer instructions are no longer pending');
            }
            instructions = current.next_action.display_bank_transfer_instructions;
          }
          const resolved = bankTransferDetails(instructions);
          if (!instructions || (!resolved.bank && !resolved.url)) {
            throw new Error('Bank transfer instructions unavailable after refresh');
          }
          const instructionsUrl = resolved.url || '';
          await sendOrderConfirmationEmail(supabaseAdmin, order, bankOrderNumber, {
            customerTemplateId: BANK_TRANSFER_ORDER_TEMPLATE_ID,
            sendAdmin: false,
            bankInstructions: instructions,
            extraParams: {
              instructions_url: instructionsUrl,
              payment_instructions_url: instructionsUrl,
              payment_due: fmtJaDate(dueDate),
            },
          });
        } catch (mailErr: any) {
          // Release only the event marker, not the stock reservation, so Stripe
          // can retry a failed lookup/send without reserving stock twice.
          console.error('[BankTransfer] instructions mail failed', { eventId: event.id, orderId: order.id });
          const { error: retryErr } = await supabaseAdmin.from('stripe_webhook_events').delete().eq('event_id', event.id);
          if (retryErr) console.error('[BankTransfer] retry marker release failed', { eventId: event.id });
          return NextResponse.json({ error: 'bank_transfer_email_failed' }, { status: 503 });
        }
      }
      return NextResponse.json({ received: true, bank_transfer: true });
    }

    if (event.type === 'payment_intent.partially_funded') {
      const pi: any = event.data.object;
      await supabaseAdmin.from('orders').update({
        payment_status: 'pending', payment_method: 'bank_transfer', updated_at: new Date().toISOString(),
      }).eq('payment_intent_id', pi.id);
      return NextResponse.json({ received: true, partially_funded: true });
    }

    if (event.type === 'payment_intent.canceled') {
      const pi: any = event.data.object;
      const { data: order } = await supabaseAdmin.from('orders')
        .select('id, payment_status, inventory_reserved_at, inventory_released_at')
        .eq('payment_intent_id', pi.id).maybeSingle();
      if (order?.inventory_reserved_at && !order.inventory_released_at && order.payment_status !== 'paid') {
        const { error: releaseErr } = await supabaseAdmin.rpc('release_bank_transfer_order', { p_order_id: order.id });
        if (releaseErr) throw releaseErr;
      }
      if (order) {
        await supabaseAdmin.from('orders').update({ payment_status: 'failed', order_status: 'cancelled' }).eq('id', order.id);
      }
      return NextResponse.json({ received: true, canceled: true });
    }

    if (event.type === 'payment_intent.succeeded') {
      const pi: any = event.data.object;
      const paymentIntentId = pi.id as string;
      const amountReceived = Number(pi.amount_received ?? pi.amount ?? 0);

      // 注文レコードを検索（最大3回リトライ、各1秒待機）
      let order: any = null;
      let orderErr: any = null;
      const maxRetries = 3;
      let retryCount = 0;

      while (retryCount < maxRetries && !order) {
        const result = await supabaseAdmin
          .from('orders')
          .select(
            'id, created_at, order_number, first_name, last_name, email, phone, shipping_address, shipping_city, shipping_postal_code, subtotal, shipping_cost, total, payment_status, payment_method, order_status, coupon_id, notes, auth_user_id, stripe_subscription_id, subscription_interval, inventory_reserved_at, payment_due_at'
          )
          .eq('payment_intent_id', paymentIntentId)
          .maybeSingle();

        orderErr = result.error;
        order = result.data;

        if (order) break;

        if (retryCount < maxRetries - 1) {
          await new Promise((resolve) => setTimeout(resolve, 1000));
          retryCount++;
        } else {
          break;
        }
      }

      if (orderErr) {
        console.error('[Webhook] Order fetch error:', orderErr);
        try {
          await supabaseAdmin.from('stripe_webhook_events').delete().eq('event_id', event.id);
        } catch {}
        return NextResponse.json(
          { error: 'order_fetch_error', message: orderErr.message },
          { status: 500 }
        );
      }

      if (!order) {
        console.error('[Webhook] Order not found for payment_intent_id:', paymentIntentId, {
          amountReceived,
          eventId: event.id,
          retryCount,
        });
        return NextResponse.json({
          received: true,
          warning: 'order_not_found',
          payment_intent_id: paymentIntentId,
          message: 'Order record not found. Manual review required.',
        });
      }

      if (isDuplicateEvent && order.payment_status === 'paid' &&
          (pi?.metadata?.type !== 'subscription_init' || order.stripe_subscription_id)) {
        return NextResponse.json({ received: true, duplicate: true, skipped: 'already_paid' });
      }

      if (Number(order.total) !== amountReceived) {
        console.error('Amount mismatch', { orderTotal: order.total, amountReceived, paymentIntentId });
        const mismatchNote = `[webhook] amount_mismatch: order.total=${order.total}, pi.amount_received=${amountReceived}`;
        await supabaseAdmin
          .from('orders')
          .update({
            notes: `${order.notes ? `${order.notes}\n` : ''}${mismatchNote}`,
            updated_at: new Date().toISOString(),
          })
          .eq('id', order.id);
        // 金額不一致の注文は支払済みにせず、在庫減算・発送処理も行わない。
        return NextResponse.json({
          received: true,
          warning: 'amount_mismatch',
          payment_intent_id: paymentIntentId,
          manual_review_required: true,
        });
      }

      const wasPaid = order.payment_status === 'paid';
      let actualPaymentMethod: string;
      try {
        actualPaymentMethod = await resolveStripePaymentMethod(stripe, pi);
      } catch (error) {
        console.error('[Webhook] actual payment method lookup failed', {
          paymentIntentId,
          eventId: event.id,
          message: error instanceof Error ? error.message : 'unknown',
        });
        // Keep the order unchanged and let Stripe retry this event.
        return NextResponse.json({ error: 'payment_method_lookup_failed' }, { status: 500 });
      }
      const wasBankTransfer = actualPaymentMethod === 'bank_transfer';

      const nextOrderNumber = order.order_number || generateOrderNumber();
      const nowIso = new Date().toISOString();
      const nextNotes = (order as any).notes;

      const { error: updErr } = await supabaseAdmin
        .from('orders')
        .update({
          payment_status: 'paid',
          paid_at: nowIso,
          payment_method: actualPaymentMethod,
          order_number: nextOrderNumber,
          order_status: 'processing',
          notes: nextNotes ?? null,
          updated_at: nowIso,
        })
        .eq('id', order.id);
      if (updErr) throw updErr;

      // 副作用（在庫減算/GAS/クーポン）は「paidへ遷移する瞬間」にだけ実行
      if (!wasPaid) {
        if (pi?.metadata?.type === 'subscription_init') {
          try {
            await enforceFirstSubscriptionGift(supabaseAdmin, order);
          } catch (giftError: any) {
            // 特典判定に失敗しても決済処理自体は止めず、管理ログに残す。
            console.error('[SubscriptionGift] eligibility enforcement failed', giftError?.message || giftError);
          }
        }
        try {
          const payload = {
            created_at: order.created_at,
            order_number: nextOrderNumber,
            name:
              `${order.last_name ?? ''}${order.first_name ? ` ${order.first_name}` : ''}`.trim() ||
              `${order.first_name ?? ''} ${order.last_name ?? ''}`.trim(),
            email: order.email,
            phone: order.phone,
            shipping_address: order.shipping_address,
            shipping_city: order.shipping_city,
            shipping_postal_code: order.shipping_postal_code,
            subtotal: order.subtotal,
            shipping_cost: order.shipping_cost,
            total: order.total,
            payment_status: 'paid',
            order_status: 'processing',
          };
          await postToGAS(payload);
        } catch (gasErr: any) {
          console.error('[GAS] unexpected error (ignored)', gasErr?.message || gasErr, gasErr);
        }

        // お客様へ注文確認メールを送信（失敗してもwebhookは止めない）
        try {
          await sendOrderConfirmationEmail(
            supabaseAdmin,
            order,
            nextOrderNumber,
            wasBankTransfer ? { customerTemplateId: BANK_TRANSFER_PAID_TEMPLATE_ID } : undefined
          );
        } catch (mailErr: any) {
          console.error('[OrderMail] failed to send (ignored)', mailErr?.message || mailErr);
        }

        const { data: items, error: itemsErr } = await supabaseAdmin
          .from('order_items')
          .select('product_id, quantity, selected_options')
          .eq('order_id', order.id);
        if (itemsErr) throw itemsErr;

        if (!order.inventory_reserved_at) {
          for (const it of items || []) {
            const pid = it.product_id;
            const qty = Number(it.quantity || 0);
            const selected = it.selected_options ?? null;
            if (!pid || !qty) continue;
            const { error: rpcErr } = await supabaseAdmin.rpc('decrement_product_stock', {
              p_product_id: pid,
              p_selected_options: selected,
              p_qty: qty,
            });
            if (rpcErr) console.error('decrement_product_stock failed', { pid, qty, rpcErr });
          }
        }

        if (order.coupon_id) {
          const { error: couponErr } = await recordCouponUsage(supabaseAdmin, order);
          if (couponErr) {
            console.error('increment_coupon_usage failed', { couponId: order.coupon_id, couponErr });
          }
        }

        // イベントマイル付与（ログインユーザーかつ対象商品が含まれる場合）
        await grantEventMilesForOrder(supabaseAdmin, order.id);

      }

      // Also retry incomplete contract creation after the initial payment is already recorded.
      if (pi?.metadata?.type === 'subscription_init' && !order.stripe_subscription_id) {
        try {
          await createDeferredSubscription(stripe, supabaseAdmin, pi, order);
        } catch {
          await supabaseAdmin.from('stripe_webhook_events').delete().eq('event_id', event.id);
          return NextResponse.json({ error: 'subscription_creation_incomplete' }, { status: 503 });
        }
      }

      return NextResponse.json({ received: true });
    }

    if (event.type === 'payment_intent.payment_failed') {
      const pi: any = event.data.object;
      const paymentIntentId = pi.id as string;
      await supabaseAdmin
        .from('orders')
        .update({ payment_status: 'failed' })
        .eq('payment_intent_id', paymentIntentId);
      return NextResponse.json({ received: true });
    }

    // ============================================================
    // 定期購入: Subscription ライフサイクル
    // ============================================================
    if (
      event.type === 'customer.subscription.created' ||
      event.type === 'customer.subscription.updated'
    ) {
      const sub: any = event.data.object;
      const stripeSubscriptionId = sub.id as string;
      const stripeCustomerId = sub.customer as string;
      const status = sub.status as string;
      const intervalFromMeta = sub.metadata?.interval || null;
      // 新しい Stripe API では current_period_end は subscription item 側にある
      const periodEndUnix =
        sub.current_period_end ??
        sub.items?.data?.[0]?.current_period_end ??
        null;
      const currentPeriodEnd = periodEndUnix
        ? new Date(periodEndUnix * 1000).toISOString()
        : null;
      const canceledAt = sub.canceled_at ? new Date(sub.canceled_at * 1000).toISOString() : null;

      // 元注文から auth_user_id / email を取得
      // metadata.order_id があればそれで直接引く（最も確実）
      const orderIdFromMeta = String(sub.metadata?.order_id || '');
      let originalOrder: any = null;
      if (orderIdFromMeta) {
        const r = await supabaseAdmin
          .from('orders')
          .select('auth_user_id, email, subscription_interval')
          .eq('id', orderIdFromMeta)
          .maybeSingle();
        originalOrder = r.data;
      }
      // フォールバック: stripe_subscription_id で検索（旧フローや retry 時用）
      if (!originalOrder) {
        const r = await supabaseAdmin
          .from('orders')
          .select('auth_user_id, email, subscription_interval')
          .eq('stripe_subscription_id', stripeSubscriptionId)
          .order('created_at', { ascending: true })
          .limit(1)
          .maybeSingle();
        originalOrder = r.data;
      }

      // metadata からの fallback（レースで order がまだ更新されていない場合に有用）
      const authUserIdFromMeta = String(sub.metadata?.auth_user_id || '') || null;

      // Stripe Customer からメールを取得（フォールバック）
      let email = originalOrder?.email ?? null;
      if (!email) {
        try {
          const customer = await stripe.customers.retrieve(stripeCustomerId);
          if (customer && !(customer as any).deleted) {
            email = (customer as any).email ?? null;
          }
        } catch (e) {
          console.warn('[Webhook] failed to fetch customer email', e);
        }
      }

      // アプリ側で保持する予約変更を Stripe webhook で消さない。
      const { data: existingSubscription } = await supabaseAdmin
        .from('subscriptions')
        .select('id, metadata')
        .eq('stripe_subscription_id', stripeSubscriptionId)
        .maybeSingle();

      const row = {
        stripe_subscription_id: stripeSubscriptionId,
        stripe_customer_id: stripeCustomerId,
        auth_user_id: originalOrder?.auth_user_id ?? authUserIdFromMeta,
        email: email ?? 'unknown@example.com',
        status,
        interval: intervalFromMeta || originalOrder?.subscription_interval || 'monthly',
        // Stripeのmetadataに加えて、Stripe Subscriptionトップレベルの cancel_at_period_end も保存
        // これにより「期末解約予約中」の状態がwebhook再受信でも消えなくなる
        metadata: {
          ...mergeSubscriptionMetadata(existingSubscription?.metadata, sub.metadata),
          pause_collection: sub.pause_collection ?? null,
          cancel_at_period_end: Boolean(sub.cancel_at_period_end),
          // cancel_at（将来のキャンセル予定時刻）も入れておく
          ...(sub.cancel_at
            ? { cancel_at: new Date(sub.cancel_at * 1000).toISOString() }
            : {}),
        },
        next_billing_at: currentPeriodEnd,
        canceled_at: canceledAt,
        updated_at: new Date().toISOString(),
      };

      let upsertErr: any = null;
      try {
        // Updates merge against current DB state with compare-and-set, not the earlier read.
        const stripeState = { ...row, metadata: { ...(sub.metadata ?? {}), pause_collection: sub.pause_collection ?? null, cancel_at_period_end: Boolean(sub.cancel_at_period_end), cancel_at: sub.cancel_at ? new Date(sub.cancel_at * 1000).toISOString() : null } };
        if (existingSubscription?.id) {
          await persistSubscriptionState(supabaseAdmin, existingSubscription.id, stripeState);
        } else {
          const inserted = await supabaseAdmin.from('subscriptions').insert([row]);
          if (inserted.error?.code === '23505') {
            const { data: concurrent, error: lookupError } = await supabaseAdmin.from('subscriptions').select('id').eq('stripe_subscription_id', stripeSubscriptionId).single();
            if (lookupError || !concurrent) throw lookupError || inserted.error;
            await persistSubscriptionState(supabaseAdmin, concurrent.id, stripeState);
          } else if (inserted.error) throw inserted.error;
        }
      } catch (error) { upsertErr = error; }
      if (upsertErr) {
        console.error('[Webhook] subscriptions upsert error:', upsertErr);
        return NextResponse.json({ error: 'subscription_state_sync_failed' }, { status: 500 });
      }
      return NextResponse.json({ received: true });
    }

    if (event.type === 'customer.subscription.deleted') {
      const sub: any = event.data.object;
      const stripeSubscriptionId = sub.id as string;
      const canceledAt = sub.canceled_at
        ? new Date(sub.canceled_at * 1000).toISOString()
        : new Date().toISOString();

      const { error: updErr } = await supabaseAdmin
        .from('subscriptions')
        .update({
          status: 'canceled',
          canceled_at: canceledAt,
          updated_at: new Date().toISOString(),
        })
        .eq('stripe_subscription_id', stripeSubscriptionId);
      if (updErr) {
        console.error('[Webhook] subscriptions cancel update error:', updErr);
      }
      return NextResponse.json({ received: true });
    }

    // ============================================================
    // 定期請求の各サイクル: 新規 order を生成
    // billing_reason:
    //   - 'subscription_create' → 初回（既存の payment_intent.succeeded で処理済み）
    //   - 'subscription_cycle' → 2回目以降の自動請求
    // ============================================================
    // ============================================================
    // invoice.paid (旧API) / invoice_payment.paid (新API) のどちらでも受け付ける
    //   新API: invoice_payment object に invoice 参照と payment.payment_intent
    //          が入っているので、invoice 本体は Stripe API で取り直す。
    // ============================================================
    const eventType: string = event.type;
    if (eventType === 'invoice.paid' || eventType === 'invoice_payment.paid') {
      let invoice: any;
      let stripePaymentIntentId: string | null;

      if (eventType === 'invoice_payment.paid') {
        const invoicePayment: any = event.data.object;
        const invoiceId = invoicePayment.invoice as string | undefined;
        if (!invoiceId) {
          console.log('[Webhook] invoice_payment.paid: no invoice id');
          return NextResponse.json({ received: true, skipped: 'invoice_payment_no_invoice' });
        }
        // 完全な invoice を Stripe から取得（parent 等を展開して新API構造も拾う）
        invoice = await stripe.invoices.retrieve(invoiceId, {
          expand: ['parent', 'subscription'],
        });
        // payment_intent は invoice_payment 側に入っているケースがあるので優先
        stripePaymentIntentId =
          (invoicePayment.payment?.payment_intent as string | null | undefined) ??
          (invoice.payment_intent as string | null | undefined) ??
          null;
      } else {
        invoice = (event.data as any).object;
        stripePaymentIntentId = invoice.payment_intent as string | null;
      }

      // 新API では invoice.subscription が deprecated → parent.subscription_details.subscription にある
      // billing_reason も同様に複数候補をフォールバック
      const extractSubId = (s: any): string | null => {
        if (!s) return null;
        if (typeof s === 'string') return s;
        if (typeof s === 'object' && s.id) return s.id;
        return null;
      };
      const stripeSubscriptionId =
        extractSubId(invoice.subscription) ||
        extractSubId(invoice.parent?.subscription_details?.subscription) ||
        extractSubId(invoice.parent?.subscription) ||
        null;

      const billingReason =
        (invoice.billing_reason as string | undefined) ||
        (invoice.parent?.subscription_details?.billing_reason as string | undefined) ||
        '';

      // 1回の請求に対して invoice.paid と invoice_payment.paid の両方が届く。
      // invoice.paid 側には payment_intent が無いことがあり、以前は片方が pi_…、
      // もう片方が invoice:… をキーにして同じ請求から注文が2件できていた（2026-12-09）。
      // どちらのイベントでも必ず同じ値になる invoice ID をキーにする。
      const recurringPaymentKey = `invoice:${invoice.id}`;
      const legacyPaymentKeys = [recurringPaymentKey, stripePaymentIntentId].filter(Boolean) as string[];

      console.log('[Webhook] invoice received:', {
        eventType,
        invoiceId: invoice.id,
        stripeSubscriptionId,
        billingReason,
        stripePaymentIntentId,
        hasParent: Boolean(invoice.parent),
      });

      if (!stripeSubscriptionId) {
        console.warn('[Webhook] no subscription id on invoice', {
          eventType,
          invoiceId: invoice.id,
          invoiceSubscriptionField: invoice.subscription,
          invoiceParent: invoice.parent ? JSON.stringify(invoice.parent).slice(0, 200) : null,
        });
        return NextResponse.json({ received: true, skipped: 'not_subscription_invoice' });
      }
      if (billingReason === 'subscription_create') {
        // 初回は payment_intent.succeeded ハンドラに任せる
        return NextResponse.json({ received: true, skipped: 'first_cycle_handled_elsewhere' });
      }
      // A price/cadence change can emit a paid ¥0 invoice during a trial.
      // It is not a delivery or a second payment. Only renewal invoices create orders.
      if (!billingReason) {
        return NextResponse.json({ error: 'invoice_billing_reason_missing' }, { status: 503 });
      }
      if (billingReason !== 'subscription_cycle') {
        return NextResponse.json({ received: true, skipped: `unhandled_billing_reason:${billingReason}` });
      }
      // Use the invoice total, not amount_paid: a legitimate renewal can be
      // covered partly/fully by customer credit or discounts. Never copy the old price.
      const invoiceTotal = Number(invoice.total);
      if (invoice.total == null || !Number.isSafeInteger(invoiceTotal) || invoiceTotal < 0) {
        return NextResponse.json({ error: 'invoice_total_invalid' }, { status: 503 });
      }

      // 同じ請求の注文が既にあれば作らない（以前の pi_… キーの注文も含めて確認する）
      {
        const { data: existing, error: existingErr } = await supabaseAdmin
          .from('orders')
          .select('id')
          .in('payment_intent_id', legacyPaymentKeys)
          .limit(1);
        if (existingErr) return NextResponse.json({ error: 'recurring_order_lookup_failed' }, { status: 503 });
        if (existing && existing.length > 0) {
          return NextResponse.json({ received: true, skipped: 'order_already_exists' });
        }
      }

      const { data: subscriptionRow, error: subscriptionReadError } = await supabaseAdmin
        .from('subscriptions').select('id, metadata, interval')
        .eq('stripe_subscription_id', stripeSubscriptionId).maybeSingle();
      if (subscriptionReadError || !subscriptionRow) return NextResponse.json({ error: 'subscription_read_failed' }, { status: 503 });
      const sourceOrderId = subscriptionSourceOrderId(subscriptionRow?.metadata);
      // Split contracts share an initial order, but never share renewal membership.
      let originalQuery = supabaseAdmin
        .from('orders')
        .select('*');
      originalQuery = sourceOrderId ? originalQuery.eq('id', sourceOrderId) : originalQuery.eq('stripe_subscription_id', stripeSubscriptionId);
      const { data: original, error: origErr } = await originalQuery
        .order('created_at', { ascending: true })
        .limit(1)
        .maybeSingle();
      if (origErr) {
        console.error('[Webhook] original order fetch error:', origErr);
        return NextResponse.json({ error: 'original_order_fetch_failed' }, { status: 500 });
      }
      if (!original) {
        if (sourceOrderId) return NextResponse.json({ error: 'subscription_source_order_missing' }, { status: 503 });
        console.error('[Webhook] original order not found for subscription:', stripeSubscriptionId);
        return NextResponse.json({
          received: true,
          warning: 'original_order_not_found',
          stripe_subscription_id: stripeSubscriptionId,
        });
      }

      const newOrderNumber = generateOrderNumber();
      const nowIso = new Date().toISOString();

      // 契約変更は過去注文ではなく subscriptions.metadata に保持する。
      // 新しい発送回だけに現在の商品・配送先スナップショットを反映する。
      const currentProduct = subscriptionRow?.metadata?.current_product;
      const currentShipping = subscriptionRow?.metadata?.shipping;

      const { data: origItems, error: originalItemsError } = await supabaseAdmin
        .from('order_items')
        .select('*')
        .eq('order_id', original.id);

      if (originalItemsError) return NextResponse.json({ error: 'original_items_read_failed' }, { status: 503 });
      let contractItems: any[];
      let scopedShipping: number | null;
      try {
        contractItems = scopeSubscriptionItems(origItems || [], subscriptionRow?.metadata);
        scopedShipping = subscriptionShippingCost(subscriptionRow?.metadata);
        if (sourceOrderId && currentProduct?.product_id && contractItems.length !== 1) throw new Error('Ambiguous multi-item product change');
      } catch {
        return NextResponse.json({ error: 'subscription_item_scope_invalid' }, { status: 503 });
      }
      const newItems = contractItems.map((it: any) => {
        const next: any = cloneRecurringItem(it);
        if (sourceOrderId) next.subscription_interval = subscriptionRow.interval || it.subscription_interval;
        if (it.is_subscription && currentProduct?.product_id) {
          Object.assign(next, {
            product_id: currentProduct.product_id,
            product_title: currentProduct.product_title,
            product_price: Number(currentProduct.product_price || 0),
            product_image: currentProduct.product_image || null,
            variant: currentProduct.variant || null,
            selected_options: currentProduct.selected_options || null,
            quantity: Math.max(1, Number(currentProduct.quantity || 1)),
            line_total: Number(currentProduct.line_total || 0),
          });
        }
        return next;
      });
      const computedSubtotal = newItems.reduce((sum: number, it: any) => sum + Number(it.line_total || 0), 0);

      // 注文の複製（id, order_number, payment_intent_id 等は差し替え）
      const cloneOrder: any = { ...original };
      delete cloneOrder.id;
      delete cloneOrder.created_at;
      if (sourceOrderId) {
        cloneOrder.stripe_subscription_id = stripeSubscriptionId;
        cloneOrder.subscription_interval = subscriptionRow.interval || original.subscription_interval;
        cloneOrder.shipping_cost = scopedShipping;
        cloneOrder.shipping_method = JSON.stringify([{ cost:scopedShipping, items:contractItems.map(item => item.product_title).join(' / '), note:'初回発送日別の定期契約' }]);
        cloneOrder.payment_session_id = null;
        cloneOrder.inventory_reserved_at = null;
        cloneOrder.inventory_released_at = null;
        cloneOrder.payment_due_at = null;
        cloneOrder.coupon_id = null;
        cloneOrder.coupon_code = null;
        cloneOrder.coupon_name = null;
        cloneOrder.coupon_note = null;
        delete cloneOrder.coupon_discount_type;
        cloneOrder.discount_amount = 0;
        cloneOrder.coupon_usage_recorded = false;
        cloneOrder.event_miles_used = 0;
      }
      cloneOrder.order_number = newOrderNumber;
      cloneOrder.payment_intent_id = recurringPaymentKey;
      cloneOrder.payment_status = 'paid';
      cloneOrder.paid_at = nowIso;
      cloneOrder.order_status = 'processing';
      cloneOrder.updated_at = nowIso;
      delete cloneOrder.subscription_shipping_date;
      const chargedShippingDate = invoiceShipmentDate(invoice, subscriptionRow?.interval || original.subscription_interval);
      if (chargedShippingDate) cloneOrder.subscription_shipping_date = chargedShippingDate;
      cloneOrder.notes = `[定期請求] サイクル ${invoice.number || ''} - 元注文 ${original.order_number ?? original.id}`;
      if (newItems.length > 0) cloneOrder.subtotal = computedSubtotal;
      if (currentShipping?.postal_code) {
        const shippingNameParts = String(currentShipping.name || '').trim().split(/\s+/).filter(Boolean);
        cloneOrder.shipping_last_name = shippingNameParts[0] || null;
        cloneOrder.shipping_first_name = shippingNameParts.slice(1).join(' ') || null;
        cloneOrder.shipping_phone = currentShipping.phone || null;
        cloneOrder.shipping_postal_code = currentShipping.postal_code;
        cloneOrder.shipping_city = currentShipping.city;
        cloneOrder.shipping_address = currentShipping.address;
      }
      // 金額が異なる場合はinvoiceの値で上書き（送料変動などのため）
      cloneOrder.total = invoiceTotal;

      const { data: inserted, error: insErr } = await supabaseAdmin
        .from('orders')
        .insert([cloneOrder])
        .select('id')
        .single();
      if (insErr && String(insErr.code) === '23505') {
        // 2つの paid イベントが同時に届き、もう片方が先に注文を作った
        return NextResponse.json({ received: true, skipped: 'order_already_exists' });
      }
      if (insErr || !inserted?.id) {
        console.error('[Webhook] clone order insert error:', insErr);
        return NextResponse.json({ error: 'clone_order_failed' }, { status: 500 });
      }

      // 注文明細を複製（契約変更後の商品スナップショットを使用）
      if (newItems.length > 0) {
        newItems.forEach((it: any) => { it.order_id = inserted.id; });
        const { error: itemsErr } = await supabaseAdmin.from('order_items').insert(newItems);
        if (itemsErr) {
          console.error('[Webhook] clone order_items insert error:', itemsErr);
          // 明細なしの注文を残すと、再送時に重複判定されて復旧できなくなる。
          // 注文を戻し、イベント記録も外してStripeの再送で一式を再作成できるようにする。
          await supabaseAdmin.from('orders').delete().eq('id', inserted.id);
          await supabaseAdmin.from('stripe_webhook_events').delete().eq('event_id', event.id);
          return NextResponse.json({ error: 'clone_order_items_failed' }, { status: 500 });
        }
      }

      // 在庫減算
      if (newItems) {
        for (const it of newItems) {
          if (!it.product_id || !it.quantity) continue;
          const { error: rpcErr } = await supabaseAdmin.rpc('decrement_product_stock', {
            p_product_id: it.product_id,
            p_selected_options: it.selected_options ?? null,
            p_qty: Number(it.quantity),
          });
          if (rpcErr) {
            console.error('[Webhook] decrement_product_stock failed for recurring', { pid: it.product_id, rpcErr });
          }
        }
      }

      // GAS通知（既存形式に揃える）
      try {
        const payload = {
          created_at: nowIso,
          order_number: newOrderNumber,
          name:
            `${original.last_name ?? ''}${original.first_name ? ` ${original.first_name}` : ''}`.trim() ||
            `${original.first_name ?? ''} ${original.last_name ?? ''}`.trim(),
          email: original.email,
          phone: original.phone,
          shipping_address: cloneOrder.shipping_address,
          shipping_city: cloneOrder.shipping_city,
          shipping_postal_code: cloneOrder.shipping_postal_code,
          subtotal: cloneOrder.subtotal,
          shipping_cost: cloneOrder.shipping_cost,
          total: cloneOrder.total,
          payment_status: 'paid',
          order_status: 'processing',
          is_subscription_cycle: true,
          subscription_interval: original.subscription_interval,
        };
        await postToGAS(payload);
      } catch (gasErr: any) {
        console.error('[GAS] recurring order notify error (ignored)', gasErr?.message || gasErr);
      }

      // イベントマイル付与（定期購入も支払い完了の都度付与）
      await grantEventMilesForOrder(supabaseAdmin, inserted.id);

      // 継続決済も通常の受注と同様に、お客様・管理者へ受注通知を送る。
      // メール失敗は注文生成を巻き戻さず、Webhook成功後にログから再送できるようにする。
      try {
        await sendOrderConfirmationEmail(
          supabaseAdmin,
          { ...cloneOrder, id: inserted.id },
          newOrderNumber,
          { sendAdmin: true }
        );
      } catch (mailErr: any) {
        console.error('[OrderMail] recurring order mail failed (ignored)', mailErr?.message || mailErr);
      }

      // subscriptions テーブルの next_billing_at を進める
      try {
        const { data: subFromStripe } = await stripe.subscriptions.retrieve(stripeSubscriptionId).then(
          (s) => ({ data: s as any }),
          (err) => {
            console.warn('[Webhook] retrieve subscription failed', err?.message);
            return { data: null as any };
          }
        );
        if (subFromStripe) {
          const periodEndUnix =
            subFromStripe.current_period_end ??
            subFromStripe.items?.data?.[0]?.current_period_end ??
            null;
          await supabaseAdmin
            .from('subscriptions')
            .update({
              status: subFromStripe.status,
              next_billing_at: periodEndUnix
                ? new Date(periodEndUnix * 1000).toISOString()
                : null,
              updated_at: nowIso,
            })
            .eq('stripe_subscription_id', stripeSubscriptionId);
        }
      } catch (e: any) {
        console.warn('[Webhook] update subscriptions next_billing_at failed', e?.message);
      }

      return NextResponse.json({ received: true, new_order_id: inserted.id });
    }

    if (eventType === 'invoice.payment_failed' || eventType === 'invoice_payment.failed') {
      const failedObject: any = event.data.object;
      let invoice: any = failedObject;
      if (eventType === 'invoice_payment.failed' && failedObject.invoice) {
        invoice = await stripe.invoices.retrieve(
          typeof failedObject.invoice === 'string' ? failedObject.invoice : failedObject.invoice.id,
          { expand: ['parent', 'subscription'] }
        );
      }
      const failedSubscriptionRef =
        invoice.subscription ||
        invoice.parent?.subscription_details?.subscription ||
        invoice.parent?.subscription;
      const stripeSubscriptionId =
        typeof failedSubscriptionRef === 'string'
          ? failedSubscriptionRef
          : failedSubscriptionRef?.id || null;
      if (stripeSubscriptionId) {
        await supabaseAdmin
          .from('subscriptions')
          .update({ status: 'past_due', updated_at: new Date().toISOString() })
          .eq('stripe_subscription_id', stripeSubscriptionId);
      }
      return NextResponse.json({ received: true });
    }

    return NextResponse.json({ received: true });
  } catch (err: any) {
    console.error('stripe webhook error', err);
    return new NextResponse(`Webhook Error: ${err?.message || 'unknown'}`, { status: 400 });
  }
}

export async function GET() {
  return new NextResponse('Method Not Allowed', { status: 405 });
}
