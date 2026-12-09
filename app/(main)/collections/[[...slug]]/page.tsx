'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { useProducts } from '@/hooks/useProducts';
import { FadeInImage } from '@/components/UI';
import type { Product } from '@/types';
import { isProductPreorder, isProductSoldOut } from '@/lib/productStatus';
import YearlySubscriptionLP from '@/components/YearlySubscriptionLP';
import ProductCategoryNav, { type ProductCategoryKey } from '@/components/product/ProductCategoryNav';

function getFilterNameFromParam(param: string) {
  if (param === 'rice') return 'お米';
  if (param === 'crescent') return 'Crescentmoon';
  if (param === 'wakeari') return 'ワケあり';
  if (param === 'other') return 'その他';
  if (param === 'shiitake') return '原木しいたけ';
  if (param === 'ticket') return 'チケット';
  return 'ALL';
}

// DB上のsubcategory値とのマッチ用（表示名ではなくフィルタキー）
function getSubcategoryNameFromParam(param: string): string {
  const mapping: Record<string, string> = {
    koshihikari: 'コシヒカリ',
    kamenoo: '亀の尾',
    nikomaru: 'にこまる',
    yearly: '年間契約',
  };
  return mapping[param] ?? param;
}

type CategoryLabel = 'ALL' | 'お米' | 'Crescentmoon' | 'ワケあり' | 'その他' | '原木しいたけ' | 'チケット';

const FARMING_TERMS = ['農薬・化学肥料不使用栽培', '無農薬無化学肥料', '自然栽培'];

function getProductTitleParts(title: string) {
  const matched = title.match(/^【([^】]+)】\s*(.*)$/);
  if (!matched) return { primary: title, secondary: '', tertiary: '' };
  const [, label, rest] = matched;
  const farming = FARMING_TERMS.find((term) => rest.includes(term));
  if (!farming) return { primary: label, secondary: '', tertiary: rest.trim() };
  // 「【贈答用】【従来コシヒカリ】…」のように【】が続く場合は品種名も1行目に含める。
  const nested = rest.match(/^【([^】]+)】\s*(.*)$/);
  const name = nested ? `${label} ${nested[1]}` : label;
  const remainder = nested ? nested[2] : rest;

  const amount = remainder.match(/(?:\d+(?:\.\d+)?\s*kg|\d+合(?:\s*[×xX]\s*\d+個)?)/i)?.[0] ?? '';
  const year = remainder.match(/令和\s*\d+年(?:度|産)?/)?.[0]
    ?.replace(/\s/g, '')
    .replace(/年産$/, '年度')
    .replace(/年$/, '年度') ?? '';
  const origin = remainder.includes('新潟県佐渡産') ? '新潟県佐渡産' : '';
  const tertiary = [amount.replace(/\s+/g, ''), year, origin].filter(Boolean).join(' ');

  return { primary: name, secondary: farming, tertiary };
}

const CATEGORY_INTROS: Record<string, { image: string; alt: string; lead: string; details: string[] }> = {
  koshihikari: {
    image: '/images/home/collections/collection_koshihikari_800.webp',
    alt: '従来コシヒカリのお米',
    lead: '雑味のない甘さ。',
    details: [
      '肥料も農薬も使わない「自然栽培」で育てた、イケベジの定番品種です。余計なものを加えず、お米が本来持つ生命力に寄り添うことで、コシヒカリの甘みを邪魔しない、すっきりとした味わいと豊かな風味を引き出しています。冷めてもおいしいのも特徴です。',
      '育てているのは、山から流れる川の水がいちばん最初に入る田んぼから連なる、わずか8枚だけ。ほかの田んぼを通る前の、澄んだ水で育ったお米です。',
    ],
  },
  kamenoo: {
    image: '/images/home/collections/collection_kamenoo_800.webp',
    alt: '亀の尾のお米',
    lead: '凛とした粒感、すっきりした余韻。',
    details: [
      '明治時代に生まれ、コシヒカリやササニシキなど、現代の人気品種の祖先にあたる希少な品種「亀の尾」。粘りの強い現代のお米とは違う、さらりとした食感と、あっさりとした素朴な味わいが楽しめます。アミロースを多く含むお米で、一般的な品種に比べて、ゆっくりと消化されるといわれています。',
      '田んぼには、佐渡で使われなくなった竹をチップにして堆肥化したものを混ぜ込んでいます。多孔質な竹が土の微生物のすみかとなり、時間をかけてゆっくりと栄養が届く土づくりを実践しています。',
    ],
  },
  nikomaru: {
    image: '/images/home/collections/collection_nikomaru.png',
    alt: 'にこまるのお米',
    lead: '大粒で、冷めても弾む。',
    details: [
      '本来は西日本で多く栽培される品種「にこまる」。冷涼で秋の長い海洋性気候が特徴の佐渡で育てることで、この島でしか表現できない味わいが生まれました。',
      '佐渡の銘酒から出る酒粕と、豊かな湖が育む牡蠣殻を肥料として活用し、地域で行き場を失っていた資源を土に還しながら育てています。大粒で贅沢な食感と豊かな甘みが持ち味で、第27回米・食味分析鑑定コンクール国際大会の国際総合部門にて金賞（最多得票）を受賞。「世界最高米」の原料米にも選ばれました。',
    ],
  },
  shiitake: {
    image: '/images/renewal/lineup/shiitake.webp',
    alt: '佐渡の原木しいたけ',
    lead: '島の森が育てる、豊かな香り。',
    details: ['佐渡の自然のなかで時間をかけて育った原木しいたけ。', '肉厚な食感と、噛むほど広がる香りをお楽しみください。'],
  },
  crescent: {
    image: '/images/crescentmoon/589F7B72-C537-4904-A9AD-55F5EDFF1A71.jpg',
    alt: 'Crescentmoonのお菓子',
    lead: '佐渡の素材から生まれる、やさしいお菓子。',
    details: ['素材の味わいを大切に、手間を惜しまずひとつずつ丁寧に焼き上げています。', '贈りものにも、いつものお茶の時間にも。やさしいおいしさを佐渡から届けます。'],
  },
};

function getProductCategories(p: Product): string[] {
  const cats = (p as Product & { categories?: string[] }).categories;
  if (Array.isArray(cats) && cats.length > 0) return cats;
  return p.category ? [p.category] : [];
}

function getProductSubcategories(p: Product): string[] {
  const subs = (p as Product & { subcategories?: string[] }).subcategories;
  if (Array.isArray(subs) && subs.length > 0) return subs;
  return p.subcategory ? [p.subcategory] : [];
}

export default function CollectionsPage() {
  const params = useParams();
  const searchParams = useSearchParams();
  const slug = (params?.slug as string[] | undefined) ?? [];
  const categoryParam = slug[0];
  const subcategoryParam = slug[1];
  // SUBSCRIPTIONメニュー経由のときだけLPを表示するためのフラグ
  const isLpView = searchParams?.get('view') === 'lp' && subcategoryParam === 'yearly';

  const currentCategory = useMemo((): CategoryLabel => {
    if (categoryParam === 'rice' && subcategoryParam) return 'お米';
    if (categoryParam) return getFilterNameFromParam(categoryParam) as CategoryLabel;
    return 'ALL';
  }, [categoryParam, subcategoryParam]);

  const currentSubcategory = useMemo(() => {
    if (categoryParam === 'rice' && subcategoryParam) return subcategoryParam;
    return null;
  }, [categoryParam, subcategoryParam]);

  const { products: supabaseProducts, loading, error } = useProducts();
  const [filteredProducts, setFilteredProducts] = useState<Product[]>([]);
  const [sortOrder] = useState('manual');

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [categoryParam, subcategoryParam]);

  useEffect(() => {
    if (loading) return;
    let result: Product[] = [...supabaseProducts];

    if (currentCategory !== 'ALL') {
      if (currentCategory === 'お米') {
        result = supabaseProducts.filter((p) => {
          const cats = getProductCategories(p);
          const subs = getProductSubcategories(p);
          return cats.includes('お米') || subs.includes('年間契約') || p.title.includes('年間契約');
        });
      } else {
        result = supabaseProducts.filter((p) => {
          const cats = getProductCategories(p);
          if (currentCategory === 'ワケあり') return cats.includes('ワケあり') || cats.includes('訳あり');
          if (currentCategory === '原木しいたけ') return cats.some((cat) => /原木(しいたけ|椎茸)/.test(cat)) || /原木(しいたけ|椎茸)/.test(p.title);
          return cats.includes(currentCategory) || p.title.includes(currentCategory);
        });
      }
    }

    if (currentSubcategory && currentCategory === 'お米') {
      const subcategoryName = getSubcategoryNameFromParam(currentSubcategory);
      result = result.filter((p) => {
        const subs = getProductSubcategories(p);
        if (subs.includes(subcategoryName)) return true;
        if (currentSubcategory === 'koshihikari') return p.title.includes('コシヒカリ');
        if (currentSubcategory === 'kamenoo') return p.title.includes('亀の尾');
        if (currentSubcategory === 'nikomaru') return p.title.includes('にこまる');
        if (currentSubcategory === 'yearly') return p.title.includes('年間契約');
        return false;
      });
    }

    result.sort((a, b) => {
      const orderA = a.display_order ?? 999999;
      const orderB = b.display_order ?? 999999;
      if (orderA !== orderB) return orderA - orderB;
      if (sortOrder === 'price-asc') return a.price - b.price;
      if (sortOrder === 'price-desc') return b.price - a.price;
      return 0;
    });
    result = result.filter((p) => p.is_visible !== false);
    setFilteredProducts(result);
  }, [currentCategory, currentSubcategory, sortOrder, supabaseProducts, loading]);

  const categoryNavKey: ProductCategoryKey = currentSubcategory === 'yearly'
    ? 'subscription'
    : currentSubcategory === 'koshihikari'
      ? 'koshihikari'
      : currentSubcategory === 'kamenoo'
        ? 'kamenoo'
        : currentSubcategory === 'nikomaru'
          ? 'nikomaru'
          : currentCategory === '原木しいたけ'
            ? 'shiitake'
            : currentCategory === 'Crescentmoon'
              ? 'crescent'
              : currentCategory === 'ワケあり'
                ? 'wakeari'
              : currentCategory === 'チケット'
                ? 'ticket'
                : currentCategory === 'その他'
                  ? 'other'
                : currentCategory === 'お米'
                  ? 'rice'
              : 'all';

  const categoryIntroKey = currentSubcategory && ['koshihikari', 'kamenoo', 'nikomaru'].includes(currentSubcategory)
    ? currentSubcategory
    : categoryParam && ['shiitake', 'crescent'].includes(categoryParam)
      ? categoryParam
      : null;
  const categoryIntro = categoryIntroKey ? CATEGORY_INTROS[categoryIntroKey] : null;
  const showSubscriptionCta = categoryParam === 'rice' && (
    !currentSubcategory || ['koshihikari', 'kamenoo', 'nikomaru'].includes(currentSubcategory)
  );

  return (
    <div className="page-top-offset min-h-screen w-full overflow-x-hidden bg-white pb-36">
      {!isLpView && (
        <div className="sticky top-14 z-30 mb-28 bg-white/95 py-3 backdrop-blur-md md:top-16 md:mb-32">
          <div className="mx-auto max-w-[1160px] px-6 md:px-0">
            <h1 className="mb-5 text-center font-serif text-[22px] tracking-[0.12em] text-primary md:hidden">
              商品一覧
            </h1>
            <ProductCategoryNav current={categoryNavKey} />
          </div>
        </div>
      )}
      <div className="mx-auto max-w-[1160px] px-6 md:px-0">
        {currentSubcategory === 'yearly' && !isLpView && (
          <div className="mb-12 text-center animate-fade-in md:mb-16">
            <p className="text-xs leading-relaxed text-gray-600 md:text-sm">
              すべて<span className="text-yuunagi-ink font-medium">10%OFF</span>でお届けします。
            </p>
          </div>
        )}

        {categoryIntro && (
          <section className="mb-20 grid items-center gap-8 md:mb-28 md:grid-cols-2 md:gap-16">
            <div className="aspect-[800/394] overflow-hidden">
              <img
                src={categoryIntro.image}
                alt={categoryIntro.alt}
                loading="lazy"
                className="h-full w-full object-cover"
              />
            </div>
            <div className="space-y-5 text-gray-600">
              <p className="font-serif text-xl leading-relaxed tracking-wide text-primary md:text-2xl">
                {categoryIntro.lead}
              </p>
              <div className="space-y-3 text-sm leading-loose md:text-base">
                {categoryIntro.details.map((detail) => <p key={detail}>{detail}</p>)}
              </div>
            </div>
          </section>
        )}

        {loading && (
          <div className="flex items-center justify-center py-32">
            <div className="text-center">
              <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-gray-900 mx-auto mb-4" />
              <p className="text-sm text-gray-500">商品を読み込み中...</p>
            </div>
          </div>
        )}

        {!loading && error && (
          <div className="flex items-center justify-center py-32">
            <div className="text-center max-w-md">
              <p className="text-red-500 mb-2 font-medium">エラーが発生しました</p>
              <p className="text-sm text-gray-700">{error.message}</p>
            </div>
          </div>
        )}

        {/* 年間契約ページではLPセクションを商品一覧の上に表示 */}
        {!loading && !error && isLpView && <YearlySubscriptionLP />}

        {!loading && !error && filteredProducts.length === 0 && (
          <div className="flex items-center justify-center py-32">
            <div className="text-center">
              <p className="text-gray-500 mb-2">商品が見つかりませんでした</p>
            </div>
          </div>
        )}

        {!loading && !error && filteredProducts.length > 0 && (
          <div className={`grid grid-cols-2 gap-x-6 gap-y-16 sm:grid-cols-2 sm:gap-x-10 md:gap-y-12 lg:grid-cols-3 xl:grid-cols-4 xl:gap-x-12 ${isLpView ? 'md:mx-auto md:max-w-6xl' : ''}`}>
            {filteredProducts.map((product, index) => {
              const soldOut = isProductSoldOut(product);
              const preorder = !soldOut && isProductPreorder(product); // 在庫切れ優先
              const titleParts = getProductTitleParts(product.handle === 'start-set' ? 'お試しセット' : product.title);
              return (
              <Link
                key={product.id}
                href={product.handle === 'start-set'
                  ? '/start-set'
                  : product.handle === 'ricekeep'
                    ? '/rice-keep'
                  : isLpView
                    ? `/products/${product.handle || product.id}?type=subscription`
                    : `/products/${product.handle || product.id}`}
                className="group block opacity-0 animate-fade-in-up"
                style={{ animationDelay: `${index * 60}ms` }}
              >
                <div className="relative aspect-square bg-white overflow-hidden mb-6 flex items-center justify-center">
                  <div className="absolute inset-0 flex items-center justify-center bg-white p-2 transition-transform duration-500 ease-out group-hover:scale-[1.015] motion-reduce:transition-none">
                    <FadeInImage
                      src={product.images?.length ? product.images[0] : product.image || ''}
                      alt={product.title}
                      className="w-full h-full object-contain"
                      width={320}
                      height={320}
                    />
                  </div>
                </div>
                <div className="flex min-w-0 w-full flex-1 flex-col gap-1.5 px-2 text-left">
                  <h2 className="max-w-full overflow-hidden text-primary transition-colors group-hover:text-gray-600">
                    <span className="block max-w-full break-words text-[12px] font-semibold !leading-[1.5]">{titleParts.primary}</span>
                    {titleParts.secondary && <span className="mt-0.5 block max-w-full break-words text-[12px] font-medium !leading-[1.5]">{titleParts.secondary}</span>}
                    {titleParts.tertiary && <span className="mt-0.5 block max-w-full break-words text-[12px] font-medium !leading-[1.5]">{titleParts.tertiary}</span>}
                  </h2>
                  <p className="flex flex-wrap items-center justify-start gap-2 font-serif text-sm tracking-wide text-gray-900">
                    {(() => {
                      // 定期便ページ（LPビュー）では10%OFFの値引き価格を表示する
                      const discountPercent = isLpView
                        ? (product.subscriptionDiscountPercent && product.subscriptionDiscountPercent > 0
                            ? product.subscriptionDiscountPercent
                            : 10)
                        : 0;
                      const suffix = product.title.includes('〜') ? '〜' : '';
                      if (discountPercent > 0) {
                        const discounted = Math.round(product.price * (1 - discountPercent / 100));
                        return (
                          <span className="flex flex-wrap items-center justify-start gap-2">
                            <span className="text-gray-400 line-through text-xs">
                              ¥{product.price.toLocaleString()}
                            </span>
                            <span className="text-red-600 font-medium">
                              ¥{discounted.toLocaleString()} {suffix}
                            </span>
                            <span className="text-[10px] bg-red-50 text-red-600 px-1.5 py-0.5 rounded">
                              {discountPercent}%OFF
                            </span>
                          </span>
                        );
                      }
                      return (
                        <span>
                          ¥{product.price.toLocaleString()} {suffix}
                        </span>
                      );
                    })()}
                    {soldOut && (
                      <span className="text-[10px] font-bold tracking-widest uppercase text-red-600 border border-red-600 px-2 py-0.5">
                        売り切れ
                      </span>
                    )}
                    {preorder && (
                      <span className="text-[10px] font-bold tracking-widest uppercase text-sky-700 border border-sky-700 px-2 py-0.5">
                        予約商品
                      </span>
                    )}
                  </p>
                </div>
              </Link>
              );
            })}
          </div>
        )}

        {!loading && !error && isLpView && (
          <div className="mt-16 flex justify-center pt-12 md:mt-24 md:border-t md:border-gray-100 md:pt-16">
            <Link
              href="/subscription-faq"
              className="inline-flex min-h-11 items-center rounded-full border border-gray-300 px-7 text-sm text-primary transition-colors hover:border-primary hover:bg-primary hover:text-white"
            >
              よくある質問を見る →
            </Link>
          </div>
        )}

        {!loading && !error && showSubscriptionCta && (
          <div className="mb-12 mt-32 flex justify-center md:mt-56">
            <Link
              href="/collections/rice/yearly?view=lp"
              className="inline-flex min-h-12 items-center justify-center rounded-full bg-primary px-14 py-3 text-sm font-medium tracking-wider text-white transition-colors duration-200 hover:bg-black focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 md:px-16"
            >
              定期便を始める
            </Link>
          </div>
        )}

      </div>
    </div>
  );
}
