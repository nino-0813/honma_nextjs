'use client';

import React, { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { cleanReferrerName, type ReferrerOption } from '@/lib/customerReferrers';

export default function ReferrerDirectory({ onChange }: { onChange: () => void }) {
  const [rows, setRows] = useState<ReferrerOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      try {
        if (!supabase) throw new Error();
        const result = await supabase.rpc('admin_referrer_options');
        if (result.error) throw result.error;
        if (active) setRows(result.data || []);
      } catch {
        if (active) { setRows([]); setError('紹介者一覧を取得できませんでした。'); }
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => { active = false; };
  }, [revision]);

  async function change(row: ReferrerOption, corrected: string | null) {
    if (!supabase || saving || corrected === '') return;
    if (corrected === null && !window.confirm(`「${row.display_name}」を紹介者の候補から削除しますか？ 登録済みの顧客の紹介履歴は残ります。`)) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const result = await supabase.rpc('admin_manage_referrer', {
        p_id: row.id, p_expected_name: row.display_name, p_new_name: corrected,
      });
      if (result.error) {
        if (result.error.code === '23505') { setError('同じ氏名の紹介者がすでに登録されています。'); return; }
        if (result.error.code === 'P0002') {
          setEditing(null);
          setRevision(n => n + 1);
          setError('他の操作で紹介者が更新されました。一覧を確認してください。');
          return;
        }
        throw result.error;
      }
      setEditing(null);
      setNotice(corrected === null ? `「${row.display_name}」を候補から削除しました。` : `紹介者氏名を「${corrected}」に変更しました。`);
      setRevision(n => n + 1);
      onChange();
    } catch { setError('変更結果を確認できませんでした。一覧を更新してご確認ください。'); }
    finally { setSaving(false); }
  }

  return (
    <section aria-label="登録済みの紹介者" className="mb-4 rounded-lg border bg-white p-4">
      <div className="flex items-center justify-between">
        <h2 className="font-medium">登録済みの紹介者</h2>
        <button type="button" disabled={saving || loading}
          onClick={() => { setError(''); setEditing(null); setRevision(n => n + 1); }}
          className="rounded border px-3 py-1 text-sm">一覧を更新</button>
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
      {notice && <p role="status" className="mt-2 text-sm text-emerald-800">{notice}</p>}
      {loading ? <p className="py-2 text-sm">読み込み中…</p> :
        !rows.length && !error ? <p className="py-2 text-sm">登録済みの紹介者はいません。</p> :
        <ul className="divide-y">{rows.map(row => (
          <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm">
            {editing === row.id ? (
              <form className="flex flex-wrap items-center gap-2" onSubmit={event => {
                event.preventDefault();
                void change(row, cleanReferrerName(name));
              }}>
                <label className="flex items-center gap-2">紹介者氏名
                  <input autoFocus required maxLength={100} value={name} onChange={e => setName(e.target.value)}
                    className="rounded border px-3 py-1.5" />
                </label>
                <button disabled={saving || !cleanReferrerName(name) || cleanReferrerName(name) === row.display_name}
                  className="rounded bg-emerald-700 px-3 py-1.5 text-white disabled:opacity-50">保存</button>
                <button type="button" disabled={saving} onClick={() => setEditing(null)}>キャンセル</button>
              </form>
            ) : (
              <>
                <span>{row.display_name}</span>
                <div className="flex gap-3">
                  <button type="button" disabled={saving} aria-label={row.display_name + 'を編集'}
                    onClick={() => { setName(row.display_name); setEditing(row.id); setError(''); setNotice(''); }}
                    className="rounded border px-3 py-1">編集</button>
                  <button type="button" disabled={saving} aria-label={row.display_name + 'を削除'}
                    onClick={() => void change(row, null)} className="rounded border px-3 py-1 text-red-700">削除</button>
                </div>
              </>
            )}
          </li>
        ))}</ul>}
    </section>
  );
}
