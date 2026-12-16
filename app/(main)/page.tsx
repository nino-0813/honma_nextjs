import type { Metadata } from 'next';
import AnnouncementPopup from '@/components/AnnouncementPopup';
import Lineup from '@/components/home/Lineup';
import HeroStory from '@/components/home/HeroStory';
import SubscriptionCTA from '@/components/home/SubscriptionCTA';
import News from '@/components/home/News';

export const metadata: Metadata = {
  description:
    '自然栽培の考えをベースに、品種が秘めた旨みと香りをまっすぐに届けるため、島の有機資源で土を磨き上げ、農薬に頼らず育てました。新潟県佐渡産の自然栽培米を販売するIKEVEGE（イケベジ）の公式サイト。',
  openGraph: {
    title: 'イケベジ | 佐渡ヶ島のオーガニックファーム',
    description:
      '自然栽培の考えをベースに、品種が秘めた旨みと香りをまっすぐに届けるため、島の有機資源で土を磨き上げ、農薬に頼らず育てました。新潟県佐渡産の自然栽培米を販売するIKEVEGE（イケベジ）の公式サイト。',
    url: '/',
    images: [{ url: '/og-image.png', width: 1200, height: 630, alt: 'イケベジ | 佐渡ヶ島のオーガニックファーム' }],
  },
  alternates: { canonical: '/' },
  // Googleビジネスプロフィールのサイト所有確認用（トップページのみ）
  other: { 'business-profile-verification': '6woS_8dkBfREqwZWG2RbtosOXCngz3vPtaTHIvdb79w' },
};

/** お知らせはSupabaseから取得するため5分ごとに再生成 */
export const revalidate = 300;

/**
 * トップページ。
 *
 * 構成はベースフードのトップページに準拠:
 *   トップ動画 → イケベジとは → ラインナップ → 定期便
 *   → もっと知る → お知らせ
 *
 * 要件定義（2026-08-26）の心理導線
 * 「信頼 → 試す → 知る → 承認される → 一員になる」に対応している。
 */
export default function HomePage() {
  return (
    <div className="home-page animate-fade-in w-full overflow-x-clip">
      <AnnouncementPopup />

      {/* 1. トップ動画から手紙へつながるブランドストーリー */}
      <HeroStory />

      {/* 3. ラインナップ */}
      <Lineup />

      {/* 4. 定期便 */}
      <SubscriptionCTA desktopSplit />

      {/* 5. お知らせ */}
      <News />

    </div>
  );
}
