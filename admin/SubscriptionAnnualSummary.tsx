'use client';
import React, { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { seasonEndMonth } from '@/lib/subscriptionShipmentEstimate';
import { annualShipmentSummary } from '@/lib/subscriptionAnnualSummary';
export default function SubscriptionAnnualSummary({ orders, contracts }: { orders: any[]; contracts?: any[] }) {
  const [report, setReport] = useState<any>(null);
  const [season, setSeason] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    if (!supabase) { setFailed(true); return; }
    supabase.rpc('kg_report').then(({ data, error }) => {
      if (!live) return;
      if ((error && error.code !== 'PGRST202') || (!error && !data) || data?.accounting_paused) { setFailed(true); return; }
      const source = data || {};
      setReport(source);
      setSeason(source.seasons?.[0]?.id || '');
    });
    return () => { live = false; };
  }, []);
  if (failed) return <p className="rounded border border-amber-200 bg-amber-50 p-4 text-sm">年間発送量は未取得です。在庫設定・定期便の紐付けを確認してください。</p>;
  if (!report) return <p className="text-sm text-gray-500">年産別の発送量を読込中...</p>;
  const currentYear = Number(new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Tokyo' }).slice(0, 4));
  const years = new Set([currentYear, currentYear - 1]);
  for (const order of orders) {
    const y = Number(order.created_at?.slice(0, 4));
    if (y > 2000) { years.add(y); years.add(y - 1); }
  }
  const seasons = [...(report.seasons || [])];
  for (const year of years) if (!seasons.some(row => row.harvest_year === year)) seasons.push({ id: String(year), harvest_year: year, label: year + '年産' });
  seasons.sort((a, b) => b.harvest_year - a.harvest_year);
  const selected = season || seasons[0].id;
  const source = { ...report, seasons };
  const result = annualShipmentSummary(source, selected, orders, contracts);
  return <section className="rounded-lg border border-gray-200 bg-white p-4 space-y-3">
    <div className="flex flex-wrap gap-4 items-center"><h2 className="font-semibold">定期便の年産別発送推定量</h2><label className="text-sm">年産 <select value={selected} onChange={e => setSeason(e.target.value)} className="border rounded p-2">{seasons.map((s: any) => <option key={s.id} value={s.id}>{s.label}</option>)}</select></label></div>
    <p className="text-xs text-gray-500">商品重量kg（玄米換算前）。在庫台帳と定期契約・注文明細から発送済み量と予定量を集計します。検索・一覧フィルターには連動しません。</p>
    <div className="grid gap-3 sm:grid-cols-3">{result.rows.map(row => <div key={row.key} className="rounded border p-3"><h3>{row.label}</h3><p className="text-xs text-gray-500">期限：{seasonEndMonth(source, selected, row.key) || '未設定'}</p><p className="font-semibold text-lg">{row.shipped + row.planned === 0 && result.unclassified > 0 ? '未確定' : (row.shipped + row.planned).toLocaleString() + ' kg'}</p><p className="text-xs">発送済み {row.shipped} kg ＋ 予定 {row.planned} kg</p></div>)}</div>
    <p className="text-xs text-amber-800">品種・重量・発送予定を判定できなかった明細・発送回は集計外です（{result.unclassified}件）。</p>
  </section>;
}
