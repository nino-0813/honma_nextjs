'use client';

import CustomerReviews from '@/components/CustomerReviews';
import { productReviewCategory } from '@/lib/reviews';
import React, { useState, useEffect, useContext } from 'react';
import Link from 'next/link';
import { useProducts } from '@/hooks/useProducts';
import { Product, SubscriptionInterval, SUBSCRIPTION_INTERVAL_LABELS } from '@/types';
import { IconChevronDown } from '@/components/Icons';
import { FadeInImage, LoadingButton } from '@/components/UI';
import AcceptedCards from '@/components/AcceptedCards';
import { CartContext } from '@/providers/CartProvider';
import { supabase, checkStockAvailability, getStockForVariant } from '@/lib/supabase';
import { isProductPreorder } from '@/lib/productStatus';
import { computeFirstShippingDate, formatJapaneseDate } from '@/lib/subscriptionShipping';
import ProductGuide from '@/components/product/ProductGuide';
import StickyPurchaseBar from '@/components/product/StickyPurchaseBar';
import ProductGallery from '@/components/product/ProductGallery';
import ProductCategoryNav from '@/components/product/ProductCategoryNav';
import ProductStory from '@/components/product/ProductStory';
import SubscriptionCTA from '@/components/home/SubscriptionCTA';
import {
  trackViewItem,
  trackAddToCart,
  toAnalyticsItem,
} from '@/lib/analytics';

type PurchaseType = 'one_time' | 'subscription';

const FARMING_TERMS = ['農薬・化学肥料不使用栽培', '無農薬無化学肥料', '自然栽培'];

function getProductTitleLines(title: string): string[] {
  const explicitLines = title.split(/\n+/).map((line) => line.trim()).filter(Boolean);
  const normalized = title.replace(/\s+/g, ' ').trim();
  const structuredMatch = normalized.match(/^【([^】]+)】\s*(.*)$/);
  if (structuredMatch) {
    const [, label, rest] = structuredMatch;
    const farming = FARMING_TERMS.find((term) => rest.includes(term)) ?? '';
    // 一覧（collections）と同じく、お米の定型商品名以外は【】の中と残りをそのまま表示する。
    if (!farming) return [label, rest.trim()].filter(Boolean);
    // 「【贈答用】【従来コシヒカリ】…」のように【】が続く場合は品種名も1行目に含める。
    const nested = rest.match(/^【([^】]+)】\s*(.*)$/);
    const variety = nested ? `${label} ${nested[1]}` : label;
    const remainder = nested ? nested[2] : rest;
    const amount = remainder.match(/(?:\d+(?:\.\d+)?\s*kg|\d+合(?:\s*[×xX]\s*\d+個)?)/i)?.[0]
      ?.replace(/\s+/g, '') ?? '';
    const year = remainder.match(/令和\s*\d+年(?:度|産)?/)?.[0]
      ?.replace(/\s/g, '')
      .replace(/年産$/, '年度')
      .replace(/年$/, '年度') ?? '';
    const origin = remainder.includes('新潟県佐渡産')
      ? '新潟県佐渡産'
      : remainder.includes('佐渡産')
        ? '佐渡産'
        : '';
    const details = [amount, year, origin].filter(Boolean).join(' ');

    return [variety, farming, details].filter(Boolean);
  }

  if (explicitLines.length > 1) return explicitLines.slice(0, 3);

  const yearMatch = normalized.match(/令和\s*\d+年産/);
  if (yearMatch?.index !== undefined) {
    const beforeYear = normalized.slice(0, yearMatch.index).trim();
    const afterYear = normalized.slice(yearMatch.index + yearMatch[0].length).trim();
    return [beforeYear, yearMatch[0].replace(/\s+/g, ''), afterYear].filter(Boolean);
  }

  const originMatch = normalized.match(/\s+(新潟県佐渡産|佐渡産)/);
  if (originMatch?.index !== undefined) {
    return [normalized.slice(0, originMatch.index).trim(), normalized.slice(originMatch.index).trim()].filter(Boolean);
  }

  return [normalized];
}

function getDesktopProductTitleLines(title: string): string[] {
  // 商品名の情報順は画面幅にかかわらず統一する。
  return getProductTitleLines(title);
}

export default function ProductDetailView({ product }: { product: Product }) {
  const { products: allProducts } = useProducts();
  const [selectedImage, setSelectedImage] = useState(0);
  const [quantity, setQuantity] = useState(1);

  /**
   * 現在の選択内容をカートに追加する。
   *
   * 従来はカート追加の処理が JSX 内に2箇所インラインで書かれていたため、
   * 画面下の固定バーからも同じ挙動で呼べるよう1つにまとめた。
   * 在庫チェック・定期購入のゲート・GA4送信はいずれも従来どおり。
   *
   * @returns 追加できたら true。ゲートや在庫不足で追加しなかったら false
   */
  const addSelectionToCart = (): boolean => {
    if (!product) return false;
    // 定期購入モード時は注意事項ポップアップを表示してゲートする
    if (purchaseType === 'subscription') {
      setShowSubscriptionNotice(true);
      return false;
    }
    setStockError('');
    const variantString = getSelectedVariantString();

    if (product.hasVariants) {
      const existingCartItem = cartItems.find(
        (item) => item.product.id === product.id && item.variant === variantString
      );
      const stockCheck = checkStockAvailability(
        product,
        selectedOptions,
        quantity,
        existingCartItem?.quantity || 0
      );
      if (!stockCheck.available) {
        setStockError(stockCheck.message);
        return false;
      }
      addToCart(product, quantity, {
        variant: variantString,
        finalPrice: calculatedPrice,
        selectedOptions,
      });
    } else {
      addToCart(product, quantity, { variant: variantString });
    }

    trackAddToCart([
      toAnalyticsItem({
        id: product.id,
        title: product.title,
        price: calculatedPrice,
        quantity,
        category: product.category ?? null,
        variant: variantString || undefined,
        brand: 'one_time',
      }),
    ]);
    return true;
  };
  const [selectedOptions, setSelectedOptions] = useState<Record<string, string>>({});
  const [calculatedPrice, setCalculatedPrice] = useState(product.price);
  const [activeAccordion, setActiveAccordion] = useState<string | null>('desc');
  const { addToCart, openCart, cartItems } = useContext(CartContext);
  const [stockError, setStockError] = useState<string>('');

  // 定期購入関連 state（商品設定から取得）
  const subscriptionEnabled = Boolean(product.subscriptionEnabled);
  const subscriptionDiscountPercent = product.subscriptionDiscountPercent ?? 0;
  const subscriptionIntervals: SubscriptionInterval[] = product.subscriptionIntervals ?? [];
  const [purchaseType, setPurchaseType] = useState<PurchaseType>('one_time');
  const [subscriptionInterval, setSubscriptionInterval] = useState<SubscriptionInterval>(
    subscriptionIntervals[0] ?? 'monthly'
  );
  const [giftEligibility, setGiftEligibility] = useState<boolean | null>(null);
  const [giftEligibilityLoading, setGiftEligibilityLoading] = useState(false);
  const [wantsRiceKeepGift, setWantsRiceKeepGift] = useState<boolean | null>(null);
  const subscriptionPrice = Math.round(calculatedPrice * (1 - subscriptionDiscountPercent / 100));
  const subscriptionRiceSeason = product.subscriptionRiceSeason ?? null;
  const hasRiceMillingOptions = Boolean(
    product.variants_config?.some((type) =>
      type.options.some((option) => /^(玄米|白米|分づき)$/.test(option.value.trim()))
    )
  );

  // 定期購入の注意事項モーダル
  const [showSubscriptionNotice, setShowSubscriptionNotice] = useState(false);

  useEffect(() => {
    if (purchaseType !== 'subscription') return;
    let active = true;
    const checkEligibility = async () => {
      setGiftEligibilityLoading(true);
      try {
        const { data: { session } } = await supabase!.auth.getSession();
        if (!session?.access_token) {
          // 未ログイン時は選択を許可し、決済完了時にサーバー側で再判定する。
          if (active) setGiftEligibility(true);
          return;
        }
        const response = await fetch('/api/subscription-gift-eligibility', {
          headers: { Authorization: `Bearer ${session.access_token}` },
        });
        const payload = await response.json().catch(() => null);
        if (!response.ok) throw new Error(payload?.error || '特典の確認に失敗しました');
        if (active) {
          setGiftEligibility(Boolean(payload.eligible));
          if (!payload.eligible) setWantsRiceKeepGift(null);
        }
      } catch (error) {
        console.warn('保存袋特典の資格確認に失敗しました:', error);
        if (active) setGiftEligibility(null);
      } finally {
        if (active) setGiftEligibilityLoading(false);
      }
    };
    checkEligibility();
    return () => { active = false; };
  }, [purchaseType]);

  // 本日（日本時間）の日付表示（ハイドレーションズレ防止のためクライアントで設定）
  const [todayJp, setTodayJp] = useState<string>('');
  useEffect(() => {
    setTodayJp(formatJapaneseDate(new Date()));
  }, []);

  // URLに ?type=subscription が付いていれば「定期購入」を初期選択にする
  // （SUBSCRIPTION LP の商品一覧から入ってきたケースで初期チェックを切り替え）
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('type') === 'subscription' && subscriptionEnabled) {
      setPurchaseType('subscription');
    }
    // subscriptionEnabled は商品ロード時に確定するため依存に入れる
  }, [subscriptionEnabled]);

  // GA4: 商品詳細ページ閲覧イベント（view_item）
  // product.id が変わるたびに1回だけ発火
  useEffect(() => {
    if (!product?.id) return;
    trackViewItem([
      toAnalyticsItem({
        id: product.id,
        title: product.title,
        price: product.price,
        category: product.category ?? null,
        brand: purchaseType === 'subscription' ? 'subscription' : 'one_time',
      }),
    ]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [product?.id]);

  // 定期購入で同意した後に呼ばれる実カート追加処理
  const executeSubscriptionAddToCart = () => {
    if (!product) return;
    setStockError('');
    if (giftEligibility === true && wantsRiceKeepGift === null) {
      setStockError('お米保存袋を「希望する」または「希望しない」から選択してください。');
      setShowSubscriptionNotice(false);
      return;
    }
    const variantString =
      product.hasVariants
        ? (() => {
            // 旧 / 新 両対応
            if (product.variants_config && product.variants_config.length > 0) {
              const parts: string[] = [];
              product.variants_config.forEach((type) => {
                const opt = type.options.find((o) => o.id === selectedOptions[type.id]);
                if (opt) parts.push(opt.value);
              });
              return parts.join(' / ') || undefined;
            }
            if (product.variants && product.variants.length > 0) {
              return selectedOptions['legacy'] || product.variants[0];
            }
            return undefined;
          })()
        : undefined;

    // バリエーション付きは在庫チェック
    if (product.hasVariants) {
      const existingCartItem = cartItems.find(
        (item) => item.product.id === product.id && item.variant === variantString
      );
      const currentCartQuantity = existingCartItem?.quantity || 0;
      const stockCheck = checkStockAvailability(
        product,
        selectedOptions,
        quantity,
        currentCartQuantity
      );
      if (!stockCheck.available) {
        setStockError(stockCheck.message);
        return;
      }
    }

    addToCart(product, quantity, {
      variant: variantString,
      finalPrice: product.hasVariants ? calculatedPrice : undefined,
      selectedOptions: {
        ...(product.hasVariants ? selectedOptions : {}),
        ...(giftEligibility === true && wantsRiceKeepGift !== null
          ? { rice_keep_gift: wantsRiceKeepGift ? '希望する（1枚）' : '希望しない' }
          : {}),
      },
      subscription: {
        purchaseType: 'subscription',
        subscriptionInterval,
        subscriptionDiscountPercent,
      },
    });
    // GA4: 定期購入のカート追加イベント
    trackAddToCart([
      toAnalyticsItem({
        id: product.id,
        title: product.title,
        price: subscriptionPrice,
        quantity,
        category: product.category ?? null,
        variant: variantString || undefined,
        brand: 'subscription',
      }),
    ]);
    setShowSubscriptionNotice(false);
    openCart();
  };

  // 配送間隔の選択肢が変わったら有効な値に補正
  useEffect(() => {
    if (subscriptionIntervals.length === 0) return;
    if (!subscriptionIntervals.includes(subscriptionInterval)) {
      setSubscriptionInterval(subscriptionIntervals[0]);
    }
  }, [subscriptionIntervals, subscriptionInterval]);

  // 定期購入が無効化されたら通常購入に戻す
  useEffect(() => {
    if (!subscriptionEnabled && purchaseType === 'subscription') {
      setPurchaseType('one_time');
    }
  }, [subscriptionEnabled, purchaseType]);

  // 販売期間内かどうか
  const isWithinSalesPeriod = (p: Product | null): boolean => {
    if (!p) return true;
    const now = new Date().getTime();
    if (p.saleStartAt && new Date(p.saleStartAt).getTime() > now) return false; // 開始前
    if (p.saleEndAt && new Date(p.saleEndAt).getTime() < now) return false;     // 終了後
    return true;
  };

  // 販売期間の表示用フォーマット（例: 2026年3月1日 20:00）
  const formatSaleDateTime = (iso: string) => {
    const d = new Date(iso);
    const y = d.getFullYear();
    const m = d.getMonth() + 1;
    const day = d.getDate();
    const h = String(d.getHours()).padStart(2, '0');
    const min = String(d.getMinutes()).padStart(2, '0');
    return `${y}年${m}月${day}日 ${h}:${min}`;
  };
  
  // お問い合わせフォームの状態
  const [inquiryName, setInquiryName] = useState('');
  const [inquiryEmail, setInquiryEmail] = useState('');
  const [inquiryPhone, setInquiryPhone] = useState('');
  const [inquiryMessage, setInquiryMessage] = useState('');
  const [submittingInquiry, setSubmittingInquiry] = useState(false);
  const [inquiryStatus, setInquiryStatus] = useState<'idle' | 'success' | 'error'>('idle');
  const [inquiryErrorMessage, setInquiryErrorMessage] = useState('');

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  // 初期選択と価格計算
  useEffect(() => {
    if (product) {
      const initialOptions: Record<string, string> = {};
      let price = product.price;

      if (product.hasVariants) {
        // 新しいConfigがある場合
        if (product.variants_config && product.variants_config.length > 0) {
          product.variants_config.forEach(type => {
            // 既に選択されていれば維持、なければ最初のオプションを選択
            if (!selectedOptions[type.id] && type.options.length > 0) {
              initialOptions[type.id] = type.options[0].id;
            } else if (selectedOptions[type.id]) {
              initialOptions[type.id] = selectedOptions[type.id];
            }
          });
        } 
        // 旧形式のvariantsがある場合 (Configがない場合)
        else if (product.variants && product.variants.length > 0 && Object.keys(selectedOptions).length === 0) {
           // 旧形式は単純な文字列なので、Config形式に擬似的に扱うか、既存UIで処理するが、
           // 今回はConfig形式への移行を前提とするため、ProductEditorで保存されたデータはConfigを持つはず。
           // 旧データのみの場合は、UI側で別途ハンドリングするか、ここで変換する。
           // ここでは、旧データの場合は 'legacy_type' キーで管理する
           initialOptions['legacy'] = product.variants[0];
        }
      }

      // マージしてセット
      if (Object.keys(initialOptions).length > 0 && Object.keys(selectedOptions).length === 0) {
         setSelectedOptions(initialOptions);
      }

      // 価格再計算
      if (product.variants_config && product.variants_config.length > 0) {
        let adjustment = 0;
        product.variants_config.forEach(type => {
          const selectedOptionId = selectedOptions[type.id] || (type.options.length > 0 ? type.options[0].id : null);
          if (selectedOptionId) {
            const option = type.options.find(o => o.id === selectedOptionId);
            if (option) {
              adjustment += option.priceAdjustment || 0;
            }
          }
        });
        setCalculatedPrice(product.price + adjustment);
      } else {
        setCalculatedPrice(product.price);
      }
    }
  }, [product, selectedOptions]);

  const handleOptionChange = (typeId: string, optionId: string) => {
    setSelectedOptions(prev => ({
      ...prev,
      [typeId]: optionId
    }));
  };

  const handleLegacyOptionChange = (value: string) => {
    setSelectedOptions(prev => ({
      ...prev,
      'legacy': value
    }));
  };

  // カート追加用バリエーション文字列生成
  const getSelectedVariantString = () => {
    if (!product?.hasVariants) return undefined;
    
    if (product.variants_config && product.variants_config.length > 0) {
      const parts: string[] = [];
      product.variants_config.forEach(type => {
        const selectedOptionId = selectedOptions[type.id];
        const option = type.options.find(o => o.id === selectedOptionId);
        if (option) {
          parts.push(option.value);
        }
      });
      return parts.join(' / ');
    } else if (product.variants && product.variants.length > 0) {
      return selectedOptions['legacy'] || product.variants[0];
    }
    return undefined;
  };

  const toggleAccordion = (id: string) => {
    setActiveAccordion(activeAccordion === id ? null : id);
  };

  const handleInquirySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inquiryName || !inquiryEmail || !inquiryMessage) {
      setInquiryStatus('error');
      setInquiryErrorMessage('お名前、メールアドレス、内容は必須項目です。');
      return;
    }
    setSubmittingInquiry(true);
    setInquiryStatus('idle');
    setInquiryErrorMessage('');
    try {
      if (!supabase) throw new Error('Supabaseが利用できません。');
      const { error } = await supabase.from('inquiries').insert([{
        name: inquiryName, email: inquiryEmail, phone: inquiryPhone || null, message: inquiryMessage, status: 'new', created_at: new Date().toISOString(),
      }]);
      if (error) throw error;
      setInquiryStatus('success');
      setInquiryName(''); setInquiryEmail(''); setInquiryPhone(''); setInquiryMessage('');
    } catch (error: any) {
      setInquiryStatus('error');
      setInquiryErrorMessage(error?.message || '送信失敗');
    } finally {
      setSubmittingInquiry(false);
    }
  };

  return (
    <div className="page-top-offset min-h-screen w-full overflow-x-clip bg-white pb-24 md:pb-40 animate-fade-in">
      <div className="mx-auto max-w-[1160px] px-6 md:px-0">
        <div className="mb-12 md:mb-16"><ProductCategoryNav current="all" /></div>

        <div className="grid grid-cols-1 items-start gap-12 lg:grid-cols-2 lg:gap-12 xl:gap-16">
          {/* 左の画像は固定。右の詳細を読み終えるまで残り、そのあと一緒に流れていく */}
          <div className="lg:self-start">
            {(() => {
              const gallery = product.images && product.images.length > 0
                ? product.images
                : (product.image ? [product.image] : []);
              // バリエーションが無効な商品では SOLD OUT を出さない
              const stock = product.hasVariants ? getStockForVariant(product, selectedOptions) : null;
              return (
                <ProductGallery
                  images={gallery}
                  alt={product.title}
                  soldOut={stock !== null && stock === 0}
                />
              );
            })()}
          </div>

          <div>
            <div id="purchase-panel">
              <h1 className="mb-3 !text-[22px] font-medium leading-[1.65] tracking-wide text-primary">
                <span className="lg:hidden">
                  {getProductTitleLines(product.title).map((line, index) => (
                    <span key={`${index}-${line}`} className="block">{line}</span>
                  ))}
                </span>
                <span className="hidden lg:block">
                  {getDesktopProductTitleLines(product.title).map((line, index) => (
                    <span key={`${index}-${line}`} className="block">{line}</span>
                  ))}
                </span>
              </h1>

              <div className={hasRiceMillingOptions ? 'mb-4 pb-2' : 'mb-8 pb-8'}>
                {subscriptionEnabled && purchaseType === 'subscription' && subscriptionDiscountPercent > 0 ? (
                  <div className="flex items-baseline gap-3 mb-1">
                    <span className="text-xl md:text-2xl font-serif text-primary">¥{subscriptionPrice.toLocaleString()}</span>
                    <span className="text-xs text-gray-500">（税込）</span>
                  </div>
                ) : (
                  <div className="mb-1 flex items-baseline gap-3">
                    <span className="text-xl font-serif text-primary md:text-2xl">¥{calculatedPrice.toLocaleString()}</span>
                    <span className="text-xs text-gray-500">（税込）</span>
                  </div>
                )}
              </div>

              {/* Variants UI */}
              {product.hasVariants && (
                <div className="mb-8 space-y-6">
                   {product.variants_config && product.variants_config.length > 0 ? (
                     // 新しいConfig形式
                     product.variants_config.map(type => (
                       <div key={type.id}>
                         <label className="block text-sm text-primary mb-3">
                           {type.name}：
                           <span className="ml-1 text-gray-500">
                             {type.options.find((o) => o.id === selectedOptions[type.id])?.value ?? '未選択'}
                           </span>
                         </label>
                         <div className="flex flex-wrap gap-2.5">
                           {type.options.map(option => {
                             const selected = selectedOptions[type.id] === option.id;
                             const isRiceMillingOption = /^(玄米|白米|分づき)$/.test(option.value.trim());
                             return (
                               <button
                                 key={option.id}
                                 onClick={() => handleOptionChange(type.id, option.id)}
                                 aria-pressed={selected}
                                 className={`min-h-11 border px-4 py-2 text-sm transition-colors ${isRiceMillingOption ? 'rounded-none' : 'rounded-full'} ${
                                   selected ? 'border-primary bg-primary text-white' : 'border-gray-300 bg-white text-primary hover:border-primary'
                                 }`}
                               >
                                 {option.value}{!isRiceMillingOption && option.priceAdjustment ? `（${option.priceAdjustment > 0 ? '+' : ''}¥${option.priceAdjustment.toLocaleString()}）` : ''}
                               </button>
                             );
                           })}
                         </div>
                       </div>
                     ))
                   ) : (
                     // 旧形式 (Legacy)
                     product.variants && product.variants.length > 0 && (
                       <div>
                         <label className="block text-sm text-gray-600 mb-2">種類</label>
                         <div className="flex flex-wrap gap-2">
                           {product.variants.map(v => (
                             <button 
                               key={v}
                               onClick={() => handleLegacyOptionChange(v)}
                               className={`px-4 py-2 border text-sm transition-colors ${
                                 selectedOptions['legacy'] === v
                                   ? 'border-black bg-black text-white'
                                   : 'border-gray-200 text-gray-500 hover:border-gray-400 bg-white hover:text-black'
                               }`}
                             >
                               {v}
                             </button>
                           ))}
                         </div>
                       </div>
                     )
                   )}
                </div>
              )}

              {(() => {
                // バリエーションが無効な場合は在庫チェックをスキップ
                if (!product?.hasVariants) {
                  return (
                    <div className="flex items-center gap-2 mb-8">
                      <span className="w-2 h-2 rounded-full bg-green-500"></span>
                      <span className="text-sm text-gray-600">在庫あり</span>
                    </div>
                  );
                }
                
                const currentStock = product ? getStockForVariant(product, selectedOptions) : null;
                const stockStatus = currentStock === null ? 'unlimited' : currentStock === 0 ? 'out' : currentStock <= 5 ? 'low' : 'available';
                const statusText = stockStatus === 'out' ? '在庫なし' : stockStatus === 'low' ? '在庫わずか' : stockStatus === 'unlimited' ? '在庫あり' : '在庫あり';
                const statusColor = stockStatus === 'out' ? 'bg-red-500' : stockStatus === 'low' ? 'bg-yellow-500' : 'bg-green-500';
                
                return (
                  <div className="flex items-center gap-2 mb-8">
                    <span className={`w-2 h-2 rounded-full ${statusColor}`}></span>
                    <span className="text-sm text-gray-600">{statusText}</span>
                  </div>
                );
              })()}

              {/* 販売期間の表示（片方だけでも自然な日本語で出す） */}
              {(product?.saleStartAt || product?.saleEndAt) && (
                <div className="mb-4">
                  <p className="text-sm text-gray-600">
                    {product.saleStartAt && product.saleEndAt && (
                      <>販売期間: {formatSaleDateTime(product.saleStartAt)} 〜 {formatSaleDateTime(product.saleEndAt)}</>
                    )}
                    {product.saleStartAt && !product.saleEndAt && (
                      <>販売開始: {formatSaleDateTime(product.saleStartAt)} から</>
                    )}
                    {!product.saleStartAt && product.saleEndAt && (
                      <>販売終了: {formatSaleDateTime(product.saleEndAt)} まで</>
                    )}
                  </p>
                </div>
              )}

              {/* 発送開始予定日の表示（予約販売） — 発送開始予定日が来たら自動で非表示 */}
              {product?.scheduledShippingDate && (() => {
                const shipStr = String(product.scheduledShippingDate).slice(0, 10);
                const now = new Date();
                const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
                const isPreorder = shipStr > todayStr;
                if (!isPreorder) return null; // 発送開始日以降は表示しない

                // YYYY-MM-DD → YYYY年M月D日 へフォーマット
                const [y, m, d] = shipStr.split('-').map((x) => Number(x));
                if (!y || !m || !d) return null;
                const formatted = `${y}年${m}月${d}日`;

                return (
                  <div className="mb-8 p-3 rounded-lg border border-sky-200 bg-sky-50">
                    <div className="flex items-center gap-2 mb-1">
                      <span className="inline-block text-[10px] font-bold tracking-widest uppercase bg-sky-700 text-white px-2 py-0.5 rounded">
                        予約商品
                      </span>
                      <span className="text-sm font-medium text-sky-900">
                        発送開始予定日: {formatted}
                      </span>
                    </div>
                    <p className="text-xs text-sky-800 mt-1">
                      ※ ご注文時にお支払いいただきますが、商品の発送は上記の日付以降になります。
                    </p>
                  </div>
                );
              })()}

              {/* 定期購入の発送スケジュール案内（定期購入が選択されているときのみ表示） */}
              {subscriptionEnabled && subscriptionIntervals.length > 0 && purchaseType === 'subscription' && (
                <div className="mb-6 rounded-lg border border-sky-200 bg-sky-50 p-4">
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <div className="flex items-center gap-2">
                      <svg className="w-5 h-5 text-sky-700" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M6.75 3v2.25M17.25 3v2.25M3 18.75V7.5a2.25 2.25 0 012.25-2.25h13.5A2.25 2.25 0 0121 7.5v11.25m-18 0A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75m-18 0v-7.5A2.25 2.25 0 015.25 9h13.5A2.25 2.25 0 0121 11.25v7.5" />
                      </svg>
                      <span className="text-sm font-medium text-sky-900">初回お届けスケジュール</span>
                    </div>
                    {todayJp && (
                      <span className="text-[11px] text-sky-700 bg-white border border-sky-200 rounded-full px-2.5 py-0.5">
                        本日 {todayJp}
                      </span>
                    )}
                  </div>
                  <div className="space-y-2.5 text-sm text-sky-900">
                    <div className="flex items-start gap-3">
                      <span className="inline-block min-w-[68px] text-center text-xs font-bold bg-white text-sky-700 border border-sky-300 rounded px-2 py-1 flex-shrink-0">
                        〜10日
                      </span>
                      <span className="leading-relaxed pt-0.5">
                        当月<span className="font-bold">15日</span>に発送いたします。
                      </span>
                    </div>
                    <div className="flex items-start gap-3">
                      <span className="inline-block min-w-[68px] text-center text-xs font-bold bg-white text-sky-700 border border-sky-300 rounded px-2 py-1 flex-shrink-0">
                        11日〜
                      </span>
                      <span className="leading-relaxed pt-0.5">
                        翌月<span className="font-bold">15日</span>に発送いたします。
                      </span>
                    </div>
                  </div>
                  <div className="text-xs text-sky-700 mt-3 pt-3 border-t border-sky-200 leading-relaxed space-y-1">
                    <p className="font-medium text-sky-900">
                      本日ご注文いただいた場合、初回の発送は
                      <span className="font-bold ml-0.5">
                        {formatJapaneseDate(
                          computeFirstShippingDate(new Date(), product.firstShippingOverrideDate ?? null)
                        )}
                      </span>
                      予定となります。
                    </p>
                    <p>※ 2回目以降のお届けは毎月15日発送となります。</p>
                  </div>
                </div>
              )}

              {/* 購入方法（ベースフードと同じく、特典を並べたラジオカード） */}
              {subscriptionEnabled && subscriptionIntervals.length > 0 && (
              <div className="mb-6 flex flex-col">
                <p className="text-sm font-medium text-primary">1. 購入方法を選ぶ</p>
                <p className="mt-1 mb-3 text-[11px] text-gray-500">※カート内のすべての商品に適用されます</p>

                {/* 定期購入 */}
                <button
                  type="button"
                  onClick={() => setPurchaseType('subscription')}
                  aria-pressed={purchaseType === 'subscription'}
                  className={`order-2 mt-3 w-full text-left border-2 rounded-sm p-4 md:p-5 transition-colors ${
                    purchaseType === 'subscription' ? 'border-primary bg-white' : 'border-gray-200 bg-white hover:border-gray-300'
                  }`}
                >
                  <span className="flex items-center justify-between gap-3">
                    <span className="flex items-center gap-2.5">
                      <span className={`w-[18px] h-[18px] rounded-full border-2 flex items-center justify-center ${purchaseType === 'subscription' ? 'border-primary' : 'border-gray-300'}`}>
                        {purchaseType === 'subscription' && <span className="w-2.5 h-2.5 rounded-full bg-primary" />}
                      </span>
                      <span className="text-sm font-medium text-primary">定期購入</span>
                    </span>
                    <span className="text-right text-sm text-primary tabular-nums">
                      <span className="flex items-center justify-end gap-2">
                        {subscriptionDiscountPercent > 0 && (
                          <span className="rounded-full bg-yuunagi px-3 py-1 text-xs font-medium text-white">
                            {subscriptionDiscountPercent}%OFF
                          </span>
                        )}
                        <span>¥{subscriptionPrice.toLocaleString()}</span>
                      </span>
                    </span>
                  </span>

                  <span className="mt-4 block border-t border-gray-100 pt-4">
                    <ul className="flex flex-col gap-2.5">
                      {[
                        'お届けに合わせて出荷直前に精米します',
                        'お米が余りそうな月はスキップできます',
                        'お届けの間隔はマイページからいつでも変更できます',
                        'いつでも解約できます',
                      ].map((t) => (
                        <li key={t} className="flex items-start gap-2 !text-[12px] !leading-relaxed text-gray-600">
                          <svg className="mt-[0.3em] h-3.5 w-3.5 shrink-0 text-yuunagi" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8">
                            <path d="M3 8.5l3.2 3.2L13 5" strokeLinecap="round" strokeLinejoin="round" />
                          </svg>
                          {t}
                        </li>
                      ))}
                    </ul>
                  </span>
                </button>

                {/* 通常購入 */}
                <button
                  type="button"
                  onClick={() => setPurchaseType('one_time')}
                  aria-pressed={purchaseType === 'one_time'}
                  className={`order-1 w-full text-left border-2 rounded-sm p-4 md:p-5 transition-colors ${
                    purchaseType === 'one_time' ? 'border-primary bg-white' : 'border-gray-200 bg-white hover:border-gray-300'
                  }`}
                >
                  <span className="flex items-center justify-between gap-3">
                    <span className="flex items-center gap-2.5">
                      <span className={`w-[18px] h-[18px] rounded-full border-2 flex items-center justify-center ${purchaseType === 'one_time' ? 'border-primary' : 'border-gray-300'}`}>
                        {purchaseType === 'one_time' && <span className="w-2.5 h-2.5 rounded-full bg-primary" />}
                      </span>
                      <span className="text-sm font-medium text-primary">今回のみ購入</span>
                    </span>
                    <span className="text-sm text-primary tabular-nums">¥{calculatedPrice.toLocaleString()}</span>
                  </span>
                </button>

                {/* 定期購入プラン選択 */}
                {purchaseType === 'subscription' && subscriptionIntervals.length > 0 && (
                  <div className="order-3 mt-6 bg-gray-50 rounded p-4">
                    <p className="text-xs font-medium text-gray-700 mb-3">2. お届け頻度を選ぶ</p>
                    <div className="space-y-2">
                      {subscriptionIntervals.map((interval) => (
                        <label
                          key={interval}
                          className={`flex items-center justify-between p-3 bg-white border rounded cursor-pointer transition-colors ${
                            subscriptionInterval === interval ? 'border-primary' : 'border-gray-200 hover:border-gray-300'
                          }`}
                        >
                          <div className="flex items-center gap-3">
                            <span className={`w-4 h-4 rounded-full border-2 flex items-center justify-center ${
                              subscriptionInterval === interval ? 'border-primary' : 'border-gray-300'
                            }`}>
                              {subscriptionInterval === interval && (
                                <span className="w-2 h-2 rounded-full bg-primary"></span>
                              )}
                            </span>
                            <span className="text-sm text-primary">{SUBSCRIPTION_INTERVAL_LABELS[interval]}</span>
                          </div>
                          <input
                            type="radio"
                            name="subscription-interval"
                            value={interval}
                            checked={subscriptionInterval === interval}
                            onChange={() => setSubscriptionInterval(interval)}
                            className="sr-only"
                          />
                        </label>
                      ))}
                    </div>
                  </div>
                )}
                {purchaseType === 'subscription' && giftEligibilityLoading && (
                  <p className="order-4 mt-4 text-xs text-gray-500">初回特典の対象を確認しています…</p>
                )}
                {purchaseType === 'subscription' && !giftEligibilityLoading && giftEligibility === true && (
                  <fieldset className="order-4 mt-6 border-t border-gray-100 pt-5">
                    <legend className="text-xs font-medium text-gray-700">3. 初回限定 お米保存袋</legend>
                    <p className="mt-1 text-[11px] leading-relaxed text-gray-500">
                      定期便を初めてご注文のお客様限定です。初回発送に1枚同梱します。注文後の変更はできません。
                    </p>
                    <div className="mt-3 grid grid-cols-2 gap-2">
                      {[
                        { value: false, label: '希望しない' },
                        { value: true, label: '希望する' },
                      ].map((option) => (
                        <label key={option.label} className={`flex min-h-11 cursor-pointer items-center justify-center border px-3 text-xs transition-colors ${wantsRiceKeepGift === option.value ? 'border-primary bg-primary text-white' : 'border-gray-200 bg-white text-gray-600 hover:border-gray-400'}`}>
                          <input type="radio" name="rice-keep-gift" checked={wantsRiceKeepGift === option.value} onChange={() => setWantsRiceKeepGift(option.value)} className="sr-only" />
                          {option.label}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                )}
              </div>
              )}

              <div className="space-y-4 mb-12">
                 {(() => {
                   // 販売期間外の場合は「販売期間外です」を表示
                   if (!isWithinSalesPeriod(product)) {
                     return (
                       <button disabled className="w-full py-4 text-sm tracking-widest uppercase bg-gray-200 text-gray-500 cursor-not-allowed">
                         販売期間外です
                       </button>
                     );
                   }
                   // バリエーションが無効な場合は在庫チェックをスキップ（常に選択可能）
                   if (!product?.hasVariants) {
                     return (
                       <>
                         <div className="flex items-center justify-between border border-gray-200 p-1 max-w-[140px] mb-6">
                            <button type="button" onClick={(e) => { 
                              e.preventDefault(); 
                              setQuantity(Math.max(1, quantity - 1));
                              setStockError('');
                            }} className="w-10 h-10 flex items-center justify-center text-gray-500 hover:text-black transition-colors">−</button>
                            <span className="text-sm font-serif w-8 text-center">{quantity}</span>
                            <button type="button" onClick={(e) => { 
                              e.preventDefault();
                              setStockError('');
                              setQuantity(quantity + 1);
                            }} className="w-10 h-10 flex items-center justify-center text-gray-500 hover:text-black transition-colors">+</button>
                         </div>
                         <LoadingButton
                           onClick={() => {
                             // 追加処理は addSelectionToCart に集約している
                             if (addSelectionToCart()) openCart();
                           }}
                           className="w-full py-4 text-sm font-semibold tracking-widest bg-yuunagi text-white hover:bg-yuunagi-ink transition-colors"
                         >
                           {purchaseType === 'subscription'
                             ? '定期購入をカートに追加する'
                             : 'カートに追加'}
                         </LoadingButton>
                         <AcceptedCards />
                         {stockError && (
                           <p className="text-sm text-red-600 mt-2 text-center">{stockError}</p>
                         )}
                       </>
                     );
                   }
                   
                   const currentStock = product ? getStockForVariant(product, selectedOptions) : null;
                   const isOutOfStock = currentStock !== null && currentStock === 0;
                   
                   return (
                     <>
                       {!isOutOfStock && (
                         <div className="flex items-center justify-between border border-gray-200 p-1 max-w-[140px] mb-6">
                            <button type="button" onClick={(e) => { 
                              e.preventDefault(); 
                              setQuantity(Math.max(1, quantity - 1));
                              setStockError('');
                            }} className="w-10 h-10 flex items-center justify-center text-gray-500 hover:text-black transition-colors">−</button>
                            <span className="text-sm font-serif w-8 text-center">{quantity}</span>
                            <button type="button" onClick={(e) => { 
                              e.preventDefault();
                              setStockError('');
                              // 在庫チェック
                              const existingCartItem = cartItems.find(
                                item => item.product.id === product.id && item.variant === getSelectedVariantString()
                              );
                              const currentCartQuantity = existingCartItem?.quantity || 0;
                              const stockCheck = checkStockAvailability(
                                product,
                                selectedOptions,
                                quantity + 1,
                                currentCartQuantity
                              );
                              if (stockCheck.available) {
                                setQuantity(quantity + 1);
                              } else {
                                setStockError(stockCheck.message);
                              }
                            }} className="w-10 h-10 flex items-center justify-center text-gray-500 hover:text-black transition-colors">+</button>
                         </div>
                       )}
                       {isOutOfStock ? (
                         <button disabled className="w-full py-4 text-sm tracking-widest bg-gray-200 text-gray-400 cursor-not-allowed">売り切れ</button>
                       ) : (
                         <>
                           <LoadingButton
                             onClick={() => {
                               // 追加処理は addSelectionToCart に集約している
                               if (addSelectionToCart()) openCart();
                             }}
                             className="group relative w-full bg-yuunagi py-4 text-sm font-semibold tracking-widest text-white transition-colors hover:bg-yuunagi-ink"
                           >
                             <div className="flex items-center justify-center w-full">
                               <span>
                                 {purchaseType === 'subscription'
                                   ? '定期購入をカートに追加する'
                                   : 'カートに追加する'}
                               </span>
                               <span className="absolute right-4 text-lg transition-transform duration-300 group-hover:translate-x-1">→</span>
                             </div>
                           </LoadingButton>
                           <AcceptedCards />
                           {product.bankTransferDisabled && <p className="text-xs text-gray-600 mt-2">銀行振込 対象外（決済はクレジットカード払いのみとなります）</p>}
                           {stockError && (
                             <p className="text-sm text-red-600 mt-2 text-center">{stockError}</p>
                           )}
                         </>
                       )}
                     </>
                   );
                 })()}
              </div>

              <CustomerReviews category={productReviewCategory(product)} />

              <div className="mt-8 border-t border-gray-200 lg:mt-12 lg:space-y-8 lg:border-t-0">
                <Link
                  href="/legal#shipping"
                  className="flex min-h-14 items-center justify-between border-b border-gray-200 py-4 transition-colors hover:text-hekishoku focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hekishoku focus-visible:ring-inset lg:min-h-0 lg:border-b-0 lg:py-0"
                >
                    <span className="text-sm font-medium tracking-wider">送料について</span>
                    <span aria-hidden="true">→</span>
                </Link>
                <div className="border-b border-gray-200 py-4 lg:border-b-0 lg:py-0">
                  <div className="flex justify-between items-center cursor-pointer py-2" onClick={() => toggleAccordion('inquiry')}>
                    <span className="text-sm font-medium tracking-wider">この商品について問い合わせる</span>
                    <IconChevronDown className={`w-4 h-4 transition-transform duration-300 ${activeAccordion === 'inquiry' ? 'rotate-180' : ''}`} />
                  </div>
                  <div className={`overflow-hidden transition-all duration-500 ease-in-out ${activeAccordion === 'inquiry' ? 'max-h-[1000px] opacity-100 mt-4' : 'max-h-0 opacity-0'}`}>
                    <form onSubmit={handleInquirySubmit} className="space-y-4 pb-4">
                      {inquiryStatus === 'success' && <div className="mb-4 p-3 bg-green-50 border border-green-200 rounded text-center"><p className="text-xs text-green-700">お問い合わせを受け付けました。</p></div>}
                      {inquiryStatus === 'error' && <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded text-center"><p className="text-xs text-red-700">{inquiryErrorMessage}</p></div>}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="flex flex-col gap-1"><label htmlFor="inquiry-name" className="text-xs font-medium text-gray-700">お名前</label><input type="text" id="inquiry-name" value={inquiryName} onChange={(e) => setInquiryName(e.target.value)} className="border border-gray-200 p-2 text-sm focus:border-black outline-none transition-colors bg-white" required /></div>
                        <div className="flex flex-col gap-1"><label htmlFor="inquiry-email" className="text-xs font-medium text-gray-700">メールアドレス</label><input type="email" id="inquiry-email" value={inquiryEmail} onChange={(e) => setInquiryEmail(e.target.value)} className="border border-gray-200 p-2 text-sm focus:border-black outline-none transition-colors bg-white" required /></div>
                      </div>
                      <div className="flex flex-col gap-1"><label htmlFor="inquiry-phone" className="text-xs font-medium text-gray-700">お電話番号</label><input type="tel" id="inquiry-phone" value={inquiryPhone} onChange={(e) => setInquiryPhone(e.target.value)} className="border border-gray-200 p-2 text-sm focus:border-black outline-none transition-colors bg-white w-full" /></div>
                      <div className="flex flex-col gap-1"><label htmlFor="inquiry-message" className="text-xs font-medium text-gray-700">内容</label><textarea id="inquiry-message" rows={4} value={inquiryMessage} onChange={(e) => setInquiryMessage(e.target.value)} className="border border-gray-200 p-2 text-sm focus:border-black outline-none transition-colors bg-white w-full resize-y" required /></div>
                      <div className="pt-2"><button type="submit" disabled={submittingInquiry} className="bg-black text-white px-6 py-2 text-xs tracking-widest hover:bg-gray-800 transition-colors disabled:opacity-50 disabled:cursor-not-allowed">{submittingInquiry ? '送信中...' : '送信'}</button></div>
                    </form>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      
        {/* 定期購入 注意事項モーダル */}
        {showSubscriptionNotice && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4 py-8"
            onClick={() => setShowSubscriptionNotice(false)}
          >
            <div
              className="relative bg-white rounded-lg shadow-xl max-w-lg w-full max-h-[90vh] overflow-y-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={() => setShowSubscriptionNotice(false)}
                aria-label="閉じる"
                className="absolute top-3 right-3 w-8 h-8 flex items-center justify-center text-gray-400 hover:text-gray-700 transition-colors"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
              <div className="p-6 md:p-8">
                <h3 className="text-lg md:text-xl font-medium text-primary mb-4 tracking-wider">
                  定期購入のご注意事項
                </h3>
                <p className="text-xs text-gray-500 mb-4">
                  お申し込み前に必ずご確認ください。
                </p>
                <ul className="space-y-3 text-sm text-gray-700 leading-relaxed mb-6">
                  <li className="flex gap-2">
                    <span className="text-primary flex-shrink-0">・</span>
                    <span>表示されている価格は1回分の価格です。</span>
                  </li>
                  <li className="flex gap-2">
                    <span className="text-primary flex-shrink-0">・</span>
                    <span>毎回表示価格に加えて送料がかかります。</span>
                  </li>
                  <li className="flex gap-2">
                    <span className="text-primary flex-shrink-0">・</span>
                    <span>
                      2回目以降の決済はお届け月の10日になされます。
                      <span className="block mt-1 text-xs text-yuunagi-ink">
                        ※初回のみご注文時に第1回目の決済がされます
                      </span>
                    </span>
                  </li>
                  <li className="flex gap-2">
                    <span className="text-primary flex-shrink-0">・</span>
                    <span>発送は毎月15日を予定しております。</span>
                  </li>
                  <li className="flex gap-2">
                    <span className="text-primary flex-shrink-0">・</span>
                    <span>
                      毎月<span className="font-medium">10日まで</span>のご注文で、初回分を<span className="font-medium">当月発送</span>いたします。
                      <span className="font-medium">11日以降</span>のご注文は、<span className="font-medium">翌月からの発送開始</span>となります。
                    </span>
                  </li>
                  <li className="flex gap-2">
                    <span className="text-primary flex-shrink-0">・</span>
                    <span>
                      マイページより次回配送の<span className="font-medium">1ヶ月スキップ</span>ができます。
                      <span className="text-yuunagi-ink">（2回連続は不可）</span>
                      配送先やお届けサイクルの変更も可能です。
                    </span>
                  </li>
                  <li className="flex gap-2">
                    <span className="text-primary flex-shrink-0">・</span>
                    <span>
                      スキップ・解約は、<span className="font-medium">次回発送予定月の9日終日まで</span>にお手続きください。
                    </span>
                  </li>
                  <li className="flex gap-2">
                    <span className="text-primary flex-shrink-0">・</span>
                    <span>
                      2回目以降の発送分に関しては当該発送月の<span className="font-medium">9日</span>までの解約申込でストップできます。
                      <span className="text-yuunagi-ink">お申し込み完了後、初回分のキャンセルはできかねますのでご了承ください。</span>
                    </span>
                  </li>
                  {(subscriptionRiceSeason === '10' || subscriptionRiceSeason === '11') && (
                    <li className="flex gap-2">
                      <span className="text-primary flex-shrink-0">・</span>
                      <span>
                        新米の切り替わる時期は毎年「
                        <span className="font-medium">{subscriptionRiceSeason}月</span>
                        」となっております。
                      </span>
                    </li>
                  )}
                </ul>
                {stockError && (
                  <p className="text-sm text-red-600 mb-3 text-center">{stockError}</p>
                )}
                <div className="flex flex-col sm:flex-row gap-3">
                  <button
                    type="button"
                    onClick={executeSubscriptionAddToCart}
                    className="flex-1 py-3 px-4 bg-primary text-white text-sm tracking-widest hover:bg-gray-800 transition-colors"
                  >
                    カートに追加する
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowSubscriptionNotice(false)}
                    className="flex-1 py-3 px-4 bg-white text-primary border border-gray-300 text-sm tracking-widest hover:bg-gray-50 transition-colors"
                  >
                    キャンセル
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        <StickyPurchaseBar
          title={product.title}
          price={calculatedPrice}
          image={product.image}
          note={isProductPreorder(product) ? '予約商品' : undefined}
          quantity={quantity}
          onQuantityChange={(next) => {
            setStockError('');
            setQuantity(next);
          }}
          onAddToCart={addSelectionToCart}
        />

        {/* 下スクロールで読む詳細（説明全文・炊き方 / 戻し方・保管方法） */}
        <ProductGuide product={product} />

        {/* テーマ別の紹介・お客様の声・よくある質問（文章と写真は仮） */}
        <ProductStory />

        {/* 定期便の案内（トップと同じパネルを流用） */}
        {/* PCでは定期便とおすすめ商品の間を以前（288px）の半分の144pxにする */}
        <div className="mt-20 md:mt-24 -mx-4 sm:-mx-6 md:mx-0 md:-mb-12">
          <SubscriptionCTA fitParent />
        </div>

        {allProducts.length > 0 && (
          <div className="mt-32 border-t border-gray-100 pt-16 md:mt-0 md:border-t-0 md:pt-0">
            <h3 className="text-center text-lg font-serif tracking-[0.2em] mb-12">おすすめ商品</h3>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-6">
              {allProducts.filter(p => p.id !== product.id).slice(0, 4).map(rel => (
                 <Link key={rel.id} href={rel.handle === 'ricekeep' ? '/rice-keep' : `/products/${rel.handle}`} className="group block">
                      <div className="aspect-square bg-[#f4f4f4] overflow-hidden mb-3 relative">
                        <div className="absolute inset-0 transition-transform duration-700 group-hover:scale-105">
                          <FadeInImage src={rel.image} alt={rel.title} className="w-full h-full" width={400} height={400} />
                        </div>
                      </div>
                      <h4 className="text-xs text-gray-600 line-clamp-1 group-hover:text-black">{rel.title}</h4>
                      <p className="text-xs font-serif mt-1">¥{rel.price.toLocaleString()}</p>
                 </Link>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
