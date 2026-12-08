'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';
import { SUBSCRIPTION_INTERVAL_LABELS, SubscriptionInterval } from '@/types';
import { computeNextShippingDate, formatJapaneseDate } from '@/lib/subscriptionShipping';
import { enrichCustomers, normalizedEmail } from '@/lib/adminCustomerData';
import { fetchAllAnalyticsPages } from '@/lib/storeAnalytics';
import { nextShipmentProduct, csvText, jstDay } from '@/lib/adminShipmentData';
import SubscriptionAnnualSummary from './SubscriptionAnnualSummary';
import { buildShipmentHandoff, shipmentTargets } from '@/lib/shipmentHandoff';
import { subscriptionOrders, subscriptionSourceOrderId } from '@/lib/subscriptionScope';

interface AdminSubscriptionRow {
  id: string;
  stripe_subscription_id: string;
  stripe_customer_id: string;
  auth_user_id: string | null;
  email: string;
  status: string;
  interval: string;
  metadata: any;
  next_billing_at: string | null;
  canceled_at: string | null;
  created_at: string;
  updated_at: string;
  referrer_name?: string;
  customer_name?: string | null;
}

interface OrderSummary {
  id: string;
  order_number: string | null;
  created_at: string;
  total: number | null;
  payment_status: string | null;
  order_status: string | null;
}

const STATUS_LABELS: Record<string, { label: string; cls: string }> = {
  active: { label: '有効', cls: 'bg-green-100 text-green-700' },
  trialing: { label: '次回発送待ち', cls: 'bg-blue-100 text-blue-700' },
  past_due: { label: '支払い遅延', cls: 'bg-red-100 text-red-700' },
  unpaid: { label: '未払い', cls: 'bg-red-100 text-red-700' },
  canceled: { label: '解約済み', cls: 'bg-gray-200 text-gray-700' },
  incomplete: { label: '処理中', cls: 'bg-yellow-100 text-yellow-700' },
  incomplete_expired: { label: '期限切れ', cls: 'bg-gray-200 text-gray-700' },
  paused: { label: '一時停止', cls: 'bg-yellow-100 text-yellow-700' },
};

const formatDate = (iso: string | null) => {
  if (!iso) return '-';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '-';
  return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

const formatYen = (n: number | null | undefined) => {
  const v = Number(n ?? 0);
  return `¥${v.toLocaleString()}`;
};

const Subscriptions: React.FC = () => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [subs, setSubs] = useState<AdminSubscriptionRow[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [intervalFilter, setIntervalFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [detailId, setDetailId] = useState<string | null>(null);
  const [detailOrders, setDetailOrders] = useState<OrderSummary[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);
  // 解約アンケート（subscription_cancellation_surveys）
  const [detailSurveys, setDetailSurveys] = useState<
    Array<{ id: string; reasons: string[]; other_text: string | null; created_at: string; email: string | null }>
  >([]);
  const [cancelingId, setCancelingId] = useState<string | null>(null);
  const [cleaningUp, setCleaningUp] = useState(false);
  const [allOrders, setAllOrders] = useState<any[]>([]);
  const [shipmentMonth, setShipmentMonth] = useState('');
  const [selectedSubs, setSelectedSubs] = useState<Set<string>>(new Set());
  const [productLoadError, setProductLoadError] = useState(false);
  const [handoffError, setHandoffError] = useState('');

  const fetchSubs = async () => {
    if (!supabase) return;
    try {
      setLoading(true);
      setError(null);
      const client = supabase;
      const data = await fetchAllAnalyticsPages<any>((from, to) => client.from('subscriptions').select('*', { count: 'exact' }).order('id').range(from, to));
      setSelectedSubs(new Set());

      const subscriptionRows = (data ?? []) as AdminSubscriptionRow[];
      const subscriptionIds = subscriptionRows.map((row) => row.stripe_subscription_id);
      const sourceOrderIds = [...new Set(subscriptionRows.map(row => subscriptionSourceOrderId(row.metadata)).filter((id): id is string => Boolean(id)))];
      const authUserIds = Array.from(
        new Set(subscriptionRows.map((row) => row.auth_user_id).filter((id): id is string => Boolean(id)))
      );

      const [linkedOrdersRes, profilesRes, sourceOrdersRes, customers] = await Promise.all([
        subscriptionIds.length > 0
          ? fetchAllAnalyticsPages<any>((from, to) => client.from('orders')
              .select('*,order_items(*)', { count: 'exact' }).in('stripe_subscription_id', subscriptionIds)
              .order('id').range(from, to)).then(data => ({ data, error: null }), error => ({ data: [], error }))
          : Promise.resolve({ data: [], error: null }),
        authUserIds.length > 0
          ? supabase.from('profiles').select('id, email, first_name, last_name').in('id', authUserIds)
          : Promise.resolve({ data: [], error: null }),
        sourceOrderIds.length > 0
          ? fetchAllAnalyticsPages<any>((from, to) => client.from('orders').select('*,order_items(*)', { count: 'exact' }).in('id', sourceOrderIds).order('id').range(from,to))
              .then(data => ({ data, error: null }), error => ({ data: [], error }))
          : Promise.resolve({ data: [], error: null }),
        fetchAllAnalyticsPages<any>((from, to) => client.from('customers')
          .select('id,email,first_name,last_name,referrer_name,referred_by_customer_id,directory_referrer_id', { count: 'exact' }).order('id').range(from, to))
          .catch(() => null),
      ]);
      const referrers = new Map<string, string>();
      for (const customer of enrichCustomers(customers || [], [], null, [], [])) {
        const email = normalizedEmail(customer.email);
        if (!email || email === 'unknown@example.com' || !customer.referrer_name) continue;
        const previous = referrers.get(email);
        referrers.set(email, previous && previous !== customer.referrer_name ? '要確認（顧客情報が複数あります）' : customer.referrer_name);
      }
      const profileEmails = new Map((profilesRes.data || []).map(profile => [profile.id, normalizedEmail(profile.email)]));
      const ordersRes = { data: [...new Map([...linkedOrdersRes.data, ...sourceOrdersRes.data].map(order => [order.id, order])).values()], error: linkedOrdersRes.error || sourceOrdersRes.error };

      if (ordersRes.error) {
        console.warn('定期購入者名の注文情報取得に失敗しました:', ordersRes.error);
      }
      setProductLoadError(Boolean(ordersRes.error));
      setAllOrders(ordersRes.data || []);
      if (profilesRes.error) {
        console.warn('定期購入者名のプロフィール取得に失敗しました:', profilesRes.error);
      }

      const namesBySubscriptionId = new Map<string, string>();
      for (const order of ordersRes.data ?? []) {
        const subscriptionId = order.stripe_subscription_id;
        if (!subscriptionId || namesBySubscriptionId.has(subscriptionId)) continue;
        const name = `${order.last_name ?? ''} ${order.first_name ?? ''}`.trim();
        if (name) namesBySubscriptionId.set(subscriptionId, name);
      }

      const namesByUserId = new Map<string, string>();
      for (const profile of profilesRes.data ?? []) {
        const name = `${profile.last_name ?? ''} ${profile.first_name ?? ''}`.trim();
        if (name) namesByUserId.set(profile.id, name);
      }

      setSubs(
        subscriptionRows.map((row) => ({
          ...row,
          referrer_name: customers === null ? '取得失敗' : referrers.get(normalizedEmail(row.email)) || referrers.get(profileEmails.get(row.auth_user_id) || ''),
          customer_name:
            namesBySubscriptionId.get(row.stripe_subscription_id) ||
            (row.auth_user_id ? namesByUserId.get(row.auth_user_id) : null) ||
            null,
        }))
      );
    } catch (e: any) {
      setError(e?.message || '定期購入の取得に失敗しました');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchSubs();
  }, []);

  const filtered = useMemo(() => {
    return subs.filter((s) => {
      if (shipmentMonth && !shipmentTargets(s,allOrders,shipmentMonth).length) return false;
      if (statusFilter !== 'all' && s.status !== statusFilter) return false;
      if (intervalFilter !== 'all' && s.interval !== intervalFilter) return false;
      if (search) {
        const q = search.toLowerCase();
        const hit =
          s.customer_name?.toLowerCase().includes(q) ||
          s.email?.toLowerCase().includes(q) ||
          s.stripe_subscription_id?.toLowerCase().includes(q) ||
          s.stripe_customer_id?.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    }).sort((a, b) => (shipmentTargets(a,allOrders,shipmentMonth)[0]?.day || '9999').localeCompare(shipmentTargets(b,allOrders,shipmentMonth)[0]?.day || '9999'));
  }, [subs, statusFilter, intervalFilter, search, shipmentMonth, allOrders]);

  const eligibleRows = filtered.filter(s => shipmentTargets(s,allOrders,shipmentMonth).length);
  const selectedRows = eligibleRows.filter(s => selectedSubs.has(s.id));
  const allSelected = eligibleRows.length > 0 && eligibleRows.every(s => selectedSubs.has(s.id));
  const handoffShipmentOrders = () => {
    try {
      const selection = buildShipmentHandoff(selectedRows, allOrders, shipmentMonth);
      if (!selection.rows.length) throw new Error('発送対象がありません');
      const key = crypto.randomUUID();
      // Only IDs and calendar dates, no names, addresses or payment information.
      sessionStorage.setItem(`ikevege:shipment:${key}`, JSON.stringify(selection));
      window.location.assign(`/admin/orders?shipment=${key}`);
    } catch (e) { setHandoffError((e as Error).message || '選択情報を保存できません。ブラウザの保存設定をご確認ください'); }
  };
  const exportShipmentList = () => {
    const rows = selectedRows.flatMap(sub => shipmentTargets(sub,allOrders,shipmentMonth).map(target => {
      const order = allOrders.find(o=>o.id===target.orderId)||null;
      const original = subscriptionOrders(sub, allOrders)[0];
      const address = order ? null : sub.metadata?.shipping;
      const snapshot = order || original;
      return { 顧客名: sub.customer_name || '氏名未登録', 発送予定日: target.day, 商品: order ? (order.order_items||[]).map((i:any)=>i.product_title).join('・') : nextShipmentProduct(sub, allOrders),
        状態: order ? order.payment_status === 'paid' ? '支払済み' : `未決済（${order.payment_status}）` : '対象回未照合／注文未作成・要確認',
        注文番号: order?.order_number || '', 契約ID: sub.stripe_subscription_id,
        数量: order ? (order.order_items || []).filter((i: any) => i.is_subscription).reduce((n: number, i: any) => n + Number(i.quantity || 0), 0) : sub.metadata?.current_product?.quantity || (original?.order_items || []).filter((i: any) => i.is_subscription).reduce((n: number, i: any) => n + Number(i.quantity || 0), 0),
        配送先: address?.address || snapshot?.shipping_address || '', 郵便番号: address?.postal_code || snapshot?.shipping_postal_code || '',
      };
    }));
    const url = URL.createObjectURL(new Blob([csvText(rows)], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url; link.download = '定期便発送予定_確認用.csv'; link.click(); URL.revokeObjectURL(url);
  };

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: subs.length };
    for (const s of subs) {
      c[s.status] = (c[s.status] ?? 0) + 1;
    }
    return c;
  }, [subs]);

  const openDetail = async (sub: AdminSubscriptionRow) => {
    setDetailId(sub.stripe_subscription_id);
    setDetailOrders([]);
    setDetailSurveys([]);
    if (!supabase) return;
    try {
      setLoadingDetail(true);
      // 関連注文
      const ordersRes = await supabase
        .from('orders')
        .select('id, order_number, created_at, total, payment_status, order_status')
        .eq('stripe_subscription_id', sub.stripe_subscription_id)
        .order('created_at', { ascending: false });
      if (ordersRes.error) throw ordersRes.error;
      const source = subscriptionSourceOrderId(sub.metadata);
      const initial = source ? allOrders.find(order => order.id === source) : null;
      const details = [...(ordersRes.data || [])];
      if (initial && !details.some(order => order.id === initial.id)) details.push(initial);
      setDetailOrders(details.sort((a,b) => b.created_at.localeCompare(a.created_at)) as OrderSummary[]);

      // 解約アンケート（service role 経由なら全件参照可能）
      try {
        const surveysRes = await supabase
          .from('subscription_cancellation_surveys')
          .select('id, reasons, other_text, created_at, email')
          .eq('stripe_subscription_id', sub.stripe_subscription_id)
          .order('created_at', { ascending: false });
        if (!surveysRes.error && surveysRes.data) {
          setDetailSurveys(
            surveysRes.data.map((row: any) => ({
              id: row.id,
              reasons: Array.isArray(row.reasons) ? row.reasons : [],
              other_text: row.other_text ?? null,
              created_at: row.created_at,
              email: row.email ?? null,
            }))
          );
        }
      } catch (surveyErr) {
        console.warn('解約アンケート取得失敗:', surveyErr);
      }
    } catch (e) {
      console.error('detail orders fetch error:', e);
    } finally {
      setLoadingDetail(false);
    }
  };

  const closeDetail = () => {
    setDetailId(null);
    setDetailOrders([]);
    setDetailSurveys([]);
  };

  /** アンケート理由キーを日本語ラベルに変換 */
  const SURVEY_REASON_LABELS: Record<string, string> = {
    price_high: '価格が高かった',
    frequency_too_often: 'お届け頻度が多かった',
    frequency_too_rare: 'お届け頻度が少なかった',
    quantity_too_much: '量が多すぎた',
    quantity_too_small: '量が少なかった',
    other_attractive_product: '他に魅力的な商品があった',
    not_satisfied_quality: '品質に満足できなかった',
    not_needed: '必要なくなった',
    other: 'その他',
  };

  const handleCancel = async (sub: AdminSubscriptionRow, immediate: boolean) => {
    if (!supabase) return;
    const msg = immediate
      ? '即時解約します。現在のサイクル分も配送されません。よろしいですか？'
      : '期末解約します。現在のサイクルの配送は予定通り、その後停止します。よろしいですか？';
    if (!window.confirm(msg)) return;
    try {
      setCancelingId(sub.stripe_subscription_id);
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const accessToken = session?.access_token;
      if (!accessToken) throw new Error('セッションが切れています');

      const res = await fetch('/api/admin/cancel-subscription', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          subscription_id: sub.stripe_subscription_id,
          cancel_at_period_end: !immediate,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || 'キャンセルに失敗しました');
      alert('キャンセル処理を受け付けました。');
      await fetchSubs();
    } catch (e: any) {
      console.error(e);
      alert(e?.message || 'キャンセルに失敗しました');
    } finally {
      setCancelingId(null);
    }
  };

  const handleSync = async () => {
    if (!supabase) return;
    try {
      setLoading(true);
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const accessToken = session?.access_token;
      if (!accessToken) throw new Error('セッションが切れています');

      // 各 subscription を Stripe から最新化（adminユーザー本人のsubscriptionだけだとカバー不足。
      // 個別sync APIではなく、シンプルに全件Webhookリフレッシュは不要。フェッチし直す）
      await fetchSubs();
    } catch (e: any) {
      alert(e?.message || '更新に失敗しました');
    } finally {
      setLoading(false);
    }
  };

  const handleCleanupAllIncomplete = async () => {
    if (!supabase) return;
    if (!window.confirm('未完了の定期購入をすべて削除します。よろしいですか？')) return;
    try {
      setCleaningUp(true);
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const accessToken = session?.access_token;
      if (!accessToken) throw new Error('セッションが切れています');

      const res = await fetch('/api/admin/cleanup-incomplete-subscriptions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || '掃除に失敗しました');
      alert(`${data?.cleaned ?? 0}件を削除しました`);
      await fetchSubs();
    } catch (e: any) {
      alert(e?.message || '掃除に失敗しました');
    } finally {
      setCleaningUp(false);
    }
  };

  const handleDeleteIncomplete = async (sub: AdminSubscriptionRow) => {
    if (!supabase) return;
    if (!window.confirm(`${sub.stripe_subscription_id} を削除します。よろしいですか？`)) return;
    try {
      setCancelingId(sub.stripe_subscription_id);
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const accessToken = session?.access_token;
      if (!accessToken) throw new Error('セッションが切れています');

      const res = await fetch('/api/admin/cleanup-incomplete-subscriptions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ subscription_id: sub.stripe_subscription_id }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || '削除に失敗しました');
      await fetchSubs();
      closeDetail();
    } catch (e: any) {
      alert(e?.message || '削除に失敗しました');
    } finally {
      setCancelingId(null);
    }
  };

  const activeSub = subs.find((s) => s.stripe_subscription_id === detailId) ?? null;

  return (
    <>
      <div className="p-6 space-y-6">
        {productLoadError ? <p role="alert">注文を取得できないため発送量を集計できません。</p> : <SubscriptionAnnualSummary orders={allOrders} contracts={subs} />}
        {/* ヘッダー: 統計 */}
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          {[
            { key: 'all', label: '全体' },
            { key: 'active', label: '有効' },
            { key: 'past_due', label: '支払い遅延' },
            { key: 'canceled', label: '解約済み' },
            { key: 'incomplete', label: '処理中' },
          ].map((s) => (
            <button
              key={s.key}
              type="button"
              onClick={() => setStatusFilter(s.key)}
              className={`text-left p-4 rounded-lg border transition-colors ${
                statusFilter === s.key
                  ? 'bg-gray-900 text-white border-gray-900'
                  : 'bg-white text-gray-900 border-gray-200 hover:border-gray-400'
              }`}
            >
              <div className="text-xs opacity-70">{s.label}</div>
              <div className="text-2xl font-semibold mt-1">{counts[s.key] ?? 0}</div>
            </button>
          ))}
        </div>

        {/* フィルター */}
        <div className="rounded-lg border border-gray-200 bg-white p-4 space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <label className="text-sm">発送対象月 <input aria-label="発送対象月" type="month" value={shipmentMonth} onChange={e => { setShipmentMonth(e.target.value); setSelectedSubs(new Set()); }} className="ml-2 border border-gray-300 rounded p-2" /></label>
            <button type="button" onClick={() => { setShipmentMonth(jstDay(new Date()).slice(0, 7)); setSelectedSubs(new Set()); }} className="text-sm underline">今月</button>
            <button type="button" onClick={() => { setShipmentMonth(''); setSelectedSubs(new Set()); }} className="text-sm underline">すべて</button>
            <label className="text-sm"><input type="checkbox" checked={allSelected} onChange={() => setSelectedSubs(new Set(allSelected ? [] : eligibleRows.map(s => s.id)))} /> 絞り込み結果の発送対象を全件選択</label>
            <span className="text-sm">選択 {selectedRows.length}契約・{buildShipmentHandoff(selectedRows,allOrders,shipmentMonth).rows.length}発送回</span>
            <button type="button" disabled={!selectedRows.length || productLoadError} onClick={exportShipmentList} className="border rounded px-3 py-2 text-sm disabled:opacity-40">発送予定CSV（確認用）</button>
            <button type="button" disabled={!selectedRows.length || productLoadError} onClick={handoffShipmentOrders} className="rounded bg-emerald-800 px-3 py-2 text-sm text-white disabled:opacity-40">選択した定期便の注文を確認</button>
          </div>
          <p className="text-xs text-gray-500">未決済・注文未作成も表示します。CSVは発送指示ではなく確認用です。注文未作成の回に過去注文を代用しません。</p>
          {selectedRows.flatMap(sub => shipmentTargets(sub,allOrders,shipmentMonth).map(target => <div key={`${sub.id}:${target.day}`} className="text-sm">{sub.customer_name||'氏名未登録'} ／ {target.day}：{target.orderId?<Link className="text-blue-700 underline" href={`/admin/orders?detail=${encodeURIComponent(target.orderId)}`}>対象回の注文を見る</Link>:'対象回未照合／注文未作成・要確認'}</div>))}
          {productLoadError && <p role="alert" className="text-sm text-red-700">商品・発送状態を取得できません。CSV出力は停止しています。</p>}
          {handoffError && <p role="alert" className="text-sm text-red-700">{handoffError}</p>}
        </div>
        <div className="bg-white border border-gray-200 rounded-lg p-4 flex flex-col sm:flex-row gap-3">
          <input
            type="text"
            placeholder="顧客名 / メール / Subscription ID / Customer ID で検索"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="flex-1 px-3 py-2 text-sm border border-gray-200 rounded-md focus:outline-none focus:border-black focus:ring-1 focus:ring-black"
          />
          <select
            value={intervalFilter}
            onChange={(e) => setIntervalFilter(e.target.value)}
            className="px-3 py-2 text-sm border border-gray-200 rounded-md bg-white"
          >
            <option value="all">配送間隔: すべて</option>
            {(Object.entries(SUBSCRIPTION_INTERVAL_LABELS) as [SubscriptionInterval, string][]).map(
              ([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              )
            )}
          </select>
          <button
            type="button"
            onClick={handleSync}
            disabled={loading}
            className="px-4 py-2 text-sm bg-white border border-gray-200 rounded-md hover:bg-gray-50 disabled:opacity-50"
          >
            {loading ? '読込中...' : '再読込'}
          </button>
          {(counts.incomplete ?? 0) + (counts.incomplete_expired ?? 0) > 0 && (
            <button
              type="button"
              onClick={handleCleanupAllIncomplete}
              disabled={cleaningUp}
              className="px-4 py-2 text-sm bg-red-50 text-red-700 border border-red-200 rounded-md hover:bg-red-100 disabled:opacity-50"
            >
              {cleaningUp
                ? '処理中...'
                : `未完了 ${(counts.incomplete ?? 0) + (counts.incomplete_expired ?? 0)} 件を掃除`}
            </button>
          )}
        </div>

        {/* 一覧テーブル */}
        <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
          {error && (
            <div className="p-4 bg-red-50 text-red-700 text-sm border-b border-red-200">{error}</div>
          )}
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 border-b border-gray-200">
                <tr>
                  <th className="text-left px-4 py-3 font-medium text-gray-700">顧客</th>
                  <th className="text-left px-4 py-3 font-medium text-gray-700">紹介者氏名</th>
                  <th className="text-left px-4 py-3 font-medium text-gray-700">商品・精米区分・重量</th>
                  <th className="text-left px-4 py-3 font-medium text-gray-700">ステータス</th>
                  <th className="text-left px-4 py-3 font-medium text-gray-700">配送頻度</th>
                  <th className="text-left px-4 py-3 font-medium text-gray-700">次回お届け</th>
                  <th className="text-right px-4 py-3 font-medium text-gray-700">操作</th>
                </tr>
              </thead>
              <tbody>
                {loading && (
                  <tr>
                    <td colSpan={7} className="text-center text-gray-500 py-12">
                      読み込み中...
                    </td>
                  </tr>
                )}
                {!loading && filtered.length === 0 && (
                  <tr>
                    <td colSpan={7} className="text-center text-gray-500 py-12">
                      該当する定期購入はありません
                    </td>
                  </tr>
                )}
                {!loading &&
                  filtered.map((sub) => {
                    const statusInfo =
                      STATUS_LABELS[sub.status] ?? { label: sub.status, cls: 'bg-gray-100 text-gray-600' };
                    const intervalLabel =
                      SUBSCRIPTION_INTERVAL_LABELS[sub.interval as SubscriptionInterval] || sub.interval;
                    const cancelAtPeriodEnd = Boolean(sub.metadata?.cancel_at_period_end);
                    return (
                      <tr key={sub.id} className="border-b border-gray-100 hover:bg-gray-50">
                        <td className="px-4 py-3">
                          <input type="checkbox" disabled={!shipmentTargets(sub,allOrders,shipmentMonth).length} aria-label={`${sub.customer_name || sub.email}を選択`} checked={selectedSubs.has(sub.id)} onChange={e => setSelectedSubs(prev => { const next = new Set(prev); if (e.target.checked) next.add(sub.id); else next.delete(sub.id); return next; })} className="mr-2" />
                          <div className="font-medium text-gray-900">{sub.customer_name || sub.email}</div>
                          {sub.customer_name && (
                            <div className="text-xs text-gray-500 mt-0.5">{sub.email}</div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-sm">{sub.referrer_name || '—'}</td>
                        <td className="px-4 py-3 font-mono text-xs text-gray-600">
                          {nextShipmentProduct(sub, allOrders)}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-block px-2.5 py-1 text-xs font-medium rounded-full ${statusInfo.cls}`}
                          >
                            {statusInfo.label}
                          </span>
                          {cancelAtPeriodEnd && sub.status !== 'canceled' && (
                            <div className="text-[10px] text-amber-700 mt-1">次回更新で停止</div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-gray-900">{intervalLabel}</td>
                        <td className="px-4 py-3 text-gray-700">{shipmentMonth ? shipmentTargets(sub,allOrders,shipmentMonth).map(t=>t.day).join(' ／ ') : formatJapaneseDate(computeNextShippingDate({ created_at: sub.created_at, next_billing_at: sub.next_billing_at, interval: sub.interval, firstShippingOverride: typeof (sub.metadata as any)?.first_shipping_override === 'string' ? (sub.metadata as any).first_shipping_override : null }))}</td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => openDetail(sub)}
                            className="text-xs text-blue-600 hover:underline"
                          >
                            詳細
                          </button>
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* 詳細パネル */}
      {activeSub && (
        <div className="fixed inset-0 z-50 flex">
          <div className="absolute inset-0 bg-black/40" onClick={closeDetail} />
          <div className="relative ml-auto h-full w-full sm:w-[560px] bg-white shadow-2xl overflow-y-auto">
            <div className="p-6 border-b border-gray-200 flex items-start justify-between">
              <div>
                <div className="text-xs text-gray-500">定期購入詳細</div>
                <div className="text-base font-medium text-gray-900 break-all">
                  {activeSub.stripe_subscription_id}
                </div>
              </div>
              <button onClick={closeDetail} className="text-gray-400 hover:text-gray-600 text-2xl leading-none">
                ×
              </button>
            </div>

            <div className="p-6 space-y-6 text-sm">
              <section>
                <h3 className="font-semibold text-gray-900 mb-3">顧客情報</h3>
                <div className="bg-gray-50 rounded-lg p-4 space-y-1">
                  {activeSub.customer_name && (
                    <div>
                      <span className="text-xs text-gray-500">氏名: </span>
                      <span className="font-medium text-gray-900">{activeSub.customer_name}</span>
                    </div>
                  )}
                  <div>
                    <span className="text-xs text-gray-500">メール: </span>
                    <span className="text-gray-900">{activeSub.email}</span>
                  </div>
                  <div>
                    <span className="text-xs text-gray-500">Customer ID: </span>
                    <span className="text-gray-900 font-mono text-xs">{activeSub.stripe_customer_id}</span>
                  </div>
                  {activeSub.auth_user_id && (
                    <div>
                      <Link
                        href={`/admin/customers/${encodeURIComponent(activeSub.email)}`}
                        className="text-xs text-blue-600 hover:underline"
                      >
                        顧客ページを開く →
                      </Link>
                    </div>
                  )}
                </div>
              </section>

              <section>
                <h3 className="font-semibold text-gray-900 mb-3">ステータス</h3>
                <div className="bg-gray-50 rounded-lg p-4 space-y-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-block px-2.5 py-1 text-xs font-medium rounded-full ${
                        STATUS_LABELS[activeSub.status]?.cls ?? 'bg-gray-100 text-gray-600'
                      }`}
                    >
                      {STATUS_LABELS[activeSub.status]?.label ?? activeSub.status}
                    </span>
                    {activeSub.metadata?.cancel_at_period_end && activeSub.status !== 'canceled' && (
                      <span className="inline-block px-2.5 py-1 text-xs font-medium rounded-full bg-amber-100 text-amber-700">
                        次回更新で停止
                      </span>
                    )}
                  </div>
                  <div>
                    <span className="text-xs text-gray-500">配送頻度: </span>
                    <span className="text-gray-900">
                      {SUBSCRIPTION_INTERVAL_LABELS[activeSub.interval as SubscriptionInterval] ||
                        activeSub.interval}
                    </span>
                  </div>
                  <div>
                    <span className="text-xs text-gray-500">次回お届け: </span>
                    <span className="text-gray-900">{formatJapaneseDate(computeNextShippingDate({ created_at: activeSub.created_at, next_billing_at: activeSub.next_billing_at, interval: activeSub.interval, firstShippingOverride: typeof (activeSub.metadata as any)?.first_shipping_override === 'string' ? (activeSub.metadata as any).first_shipping_override : null }))}</span>
                  </div>
                  <div>
                    <span className="text-xs text-gray-500">開始日: </span>
                    <span className="text-gray-900">{formatDate(activeSub.created_at)}</span>
                  </div>
                  {activeSub.canceled_at && (
                    <div>
                      <span className="text-xs text-gray-500">解約日: </span>
                      <span className="text-gray-900">{formatDate(activeSub.canceled_at)}</span>
                    </div>
                  )}
                </div>
              </section>

              <section>
                <h3 className="font-semibold text-gray-900 mb-3">
                  関連注文 ({detailOrders.length}件)
                </h3>
                {loadingDetail ? (
                  <div className="text-gray-500 text-xs">読み込み中...</div>
                ) : detailOrders.length === 0 ? (
                  <div className="text-gray-500 text-xs">関連注文がありません</div>
                ) : (
                  <div className="space-y-2">
                    {detailOrders.map((o) => (
                      <Link
                        key={o.id}
                        href={`/admin/orders?detail=${o.id}`}
                        className="block bg-gray-50 hover:bg-gray-100 rounded-lg p-3 transition-colors"
                      >
                        <div className="flex items-center justify-between">
                          <div className="min-w-0">
                            <div className="text-gray-900 font-medium truncate">
                              {o.order_number || o.id.slice(0, 8)}
                            </div>
                            <div className="text-xs text-gray-500 mt-0.5">{formatDate(o.created_at)}</div>
                            {o.id === subscriptionSourceOrderId(activeSub.metadata) && <div className="text-xs text-gray-500">初回一括決済の注文（金額は他の商品を含む合計）</div>}
                          </div>
                          <div className="text-right">
                            <div className="text-gray-900 font-medium">{formatYen(o.total)}</div>
                            <div className="text-xs text-gray-500 mt-0.5">
                              {o.payment_status === 'paid' ? '支払済' : o.payment_status || '-'}
                            </div>
                          </div>
                        </div>
                      </Link>
                    ))}
                  </div>
                )}
              </section>

              {/* 解約アンケート */}
              <section>
                <h3 className="font-semibold text-gray-900 mb-3">
                  解約アンケート ({detailSurveys.length}件)
                </h3>
                {loadingDetail ? (
                  <div className="text-gray-500 text-xs">読み込み中...</div>
                ) : detailSurveys.length === 0 ? (
                  <div className="text-gray-500 text-xs">
                    アンケート回答はまだありません。
                  </div>
                ) : (
                  <div className="space-y-3">
                    {detailSurveys.map((s) => (
                      <div key={s.id} className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-sm">
                        <div className="text-xs text-gray-500 mb-2">
                          {formatDate(s.created_at)}
                          {s.email && <span className="ml-2 text-gray-400">{s.email}</span>}
                        </div>
                        {s.reasons.length > 0 ? (
                          <div className="flex flex-wrap gap-1.5 mb-2">
                            {s.reasons.map((r) => (
                              <span
                                key={r}
                                className="inline-block px-2 py-0.5 text-xs bg-white border border-amber-300 text-amber-900 rounded"
                              >
                                {SURVEY_REASON_LABELS[r] || r}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <p className="text-xs text-gray-400 italic">理由選択なし</p>
                        )}
                        {s.other_text && (
                          <div className="mt-2 pt-2 border-t border-amber-200">
                            <p className="text-xs text-gray-500 mb-1">その他の理由:</p>
                            <p className="text-sm text-gray-800 whitespace-pre-wrap">{s.other_text}</p>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {(activeSub.status === 'active' || activeSub.status === 'trialing') && (
                <section className="pt-4 border-t border-gray-200">
                  <h3 className="font-semibold text-gray-900 mb-3">操作</h3>
                  <div className="space-y-2">
                    {!activeSub.metadata?.cancel_at_period_end && (
                      <button
                        type="button"
                        onClick={() => handleCancel(activeSub, false)}
                        disabled={cancelingId === activeSub.stripe_subscription_id}
                        className="w-full px-4 py-2.5 text-sm bg-white text-red-600 border border-red-300 rounded-md hover:bg-red-50 disabled:opacity-50"
                      >
                        期末解約（現サイクル配送後に停止）
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleCancel(activeSub, true)}
                      disabled={cancelingId === activeSub.stripe_subscription_id}
                      className="w-full px-4 py-2.5 text-sm bg-red-600 text-white rounded-md hover:bg-red-700 disabled:opacity-50"
                    >
                      即時解約（次回配送も停止）
                    </button>
                  </div>
                </section>
              )}

              {(activeSub.status === 'incomplete' || activeSub.status === 'incomplete_expired') && (
                <section className="pt-4 border-t border-gray-200">
                  <h3 className="font-semibold text-gray-900 mb-3">操作</h3>
                  <p className="text-xs text-gray-500 mb-3">
                    未完了の定期購入です。決済が完了していないため、削除しても問題ありません。
                  </p>
                  <button
                    type="button"
                    onClick={() => handleDeleteIncomplete(activeSub)}
                    disabled={cancelingId === activeSub.stripe_subscription_id}
                    className="w-full px-4 py-2.5 text-sm bg-red-600 text-white rounded-md hover:bg-red-700 disabled:opacity-50"
                  >
                    {cancelingId === activeSub.stripe_subscription_id ? '処理中...' : 'このレコードを削除'}
                  </button>
                </section>
              )}

              <section className="pt-4 border-t border-gray-200">
                <a
                  href={`https://dashboard.stripe.com/${activeSub.stripe_subscription_id.startsWith('sub_test_') || activeSub.stripe_subscription_id.includes('test') ? 'test/' : ''}subscriptions/${activeSub.stripe_subscription_id}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs text-blue-600 hover:underline"
                >
                  Stripeダッシュボードで開く →
                </a>
              </section>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default Subscriptions;
