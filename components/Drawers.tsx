'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { IconClose, IconInstagram, IconYoutube, IconChevronDown, IconPlus, IconTrash } from './Icons';
import { CartItem, SubscriptionInterval, SUBSCRIPTION_INTERVAL_LABELS } from '@/types';
import { FadeInImage } from './UI';
import AcceptedCards from './AcceptedCards';
import { supabase, checkStockAvailability } from '@/lib/supabase';
import { PRIMARY_NAV, SECONDARY_NAV } from './navigation';
import { calculateEarnableMiles } from '@/lib/eventMiles';
import { getRiceKeepPurchaseState } from '@/lib/riceKeepPurchase';
import { getStartSetPurchaseState, isStartSetBenefitLine, START_SET_BENEFIT_LIMIT } from '@/lib/startSetPurchase';
import {
  trackViewCart,
  trackBeginCheckout,
  trackRemoveFromCart,
  toAnalyticsItem,
} from '@/lib/analytics';

interface DrawerProps {
  isOpen: boolean;
  onClose: () => void;
  children: React.ReactNode;
  title?: string;
  position?: 'left' | 'right';
  panelClassName?: string;
}

const Drawer: React.FC<DrawerProps> = ({
  isOpen,
  onClose,
  children,
  title,
  position = 'right',
  panelClassName = 'w-full max-w-[350px]',
}) => {
  return (
    <>
      {/* Overlay */}
      <div 
        className={`fixed inset-0 bg-black/40 backdrop-blur-sm z-[60] transition-opacity duration-300 ${isOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
        onClick={onClose}
      />
      
      {/* Content */}
      <div 
        className={`fixed top-0 bottom-0 z-[70] ${panelClassName} bg-white shadow-2xl transition-transform duration-[400ms] ease-in-out ${
          position === 'right' 
            ? (isOpen ? 'translate-x-0 right-0' : 'translate-x-full right-0')
            : (isOpen ? 'translate-x-0 left-0' : '-translate-x-full left-0')
        }`}
      >
        <div className="flex flex-col h-full">
          <div className="flex items-center justify-between p-6 border-b border-gray-100">
            <h2 className="text-base font-serif tracking-wider font-medium">{title}</h2>
            <button onClick={onClose} className="p-2 hover:bg-gray-100 rounded-full transition-colors">
              <IconClose className="w-5 h-5 opacity-60" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto">
            {children}
          </div>
        </div>
      </div>
    </>
  );
};

interface CartDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  cartItems: CartItem[];
  onRemove: (productId: string, variant?: string, subscriptionInterval?: SubscriptionInterval) => void;
  onUpdateQuantity: (
    productId: string,
    quantity: number,
    variant?: string,
    subscriptionInterval?: SubscriptionInterval
  ) => void;
}

const cartItemKey = (item: CartItem) =>
  `${item.product.id}-${item.variant || 'default'}-${item.purchaseType ?? 'one_time'}-${item.subscriptionInterval ?? ''}`;

export const CartDrawer = ({ isOpen, onClose, cartItems, onRemove, onUpdateQuantity }: CartDrawerProps) => {
  const router = useRouter();
  const [stockErrors, setStockErrors] = useState<Record<string, string>>({});
  const total = cartItems.reduce((sum, item) => {
    const price = item.finalPrice ?? item.product.price;
    return sum + (price * item.quantity);
  }, 0);
  const riceKeepPurchase = getRiceKeepPurchaseState(cartItems);
  const startSetPurchase = getStartSetPurchaseState(cartItems);
  const purchaseIssue = riceKeepPurchase.issue || startSetPurchase.issue;

  // GA4 イベント用に CartItem を AnalyticsItem に変換するヘルパー
  const toAnalyticsItems = () =>
    cartItems.map((it) =>
      toAnalyticsItem({
        id: it.product.id,
        title: it.product.title,
        price: it.finalPrice ?? it.product.price,
        quantity: it.quantity,
        category: it.product.category ?? null,
        variant: it.variant || undefined,
        brand: it.purchaseType === 'subscription' ? 'subscription' : 'one_time',
      }),
    );

  // GA4: カートドロワーを開いたら view_cart を発火
  useEffect(() => {
    if (!isOpen) return;
    if (cartItems.length === 0) return;
    trackViewCart(toAnalyticsItems(), total);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const handleCheckout = () => {
    // GA4: チェックアウト開始
    if (cartItems.length > 0) {
      trackBeginCheckout(toAnalyticsItems(), total);
    }
    onClose();
    router.push('/checkout');
  };


  return (
    <Drawer isOpen={isOpen} onClose={onClose} title="カート">
      {cartItems.length === 0 ? (
        <div className="flex flex-col h-full justify-center items-center p-8 text-gray-400">
          <p className="mb-6 text-sm tracking-wider">カートに商品がありません</p>
          <button onClick={onClose} className="border-b border-black text-primary hover:text-gray-600 pb-1 text-sm tracking-widest transition-colors">
            買い物を続ける
          </button>
        </div>
      ) : (
        <div className="flex flex-col h-full">
          <div className="flex-1 overflow-y-auto p-6 space-y-4">
            {cartItems.map((item) => {
              const isSubscription = item.purchaseType === 'subscription' && item.subscriptionInterval;
              const itemKey = cartItemKey(item);
              return (
              <div key={itemKey} className="flex items-start gap-3 border-b border-gray-100 pb-4 last:border-b-0">
                <Link href={item.product.handle === 'ricekeep' ? '/rice-keep' : `/products/${item.product.handle}`} onClick={onClose} className="block h-20 w-20 flex-none self-start overflow-hidden rounded bg-gray-100">
                  <FadeInImage
                    src={item.product.images && item.product.images.length > 0 ? item.product.images[0] : (item.product.image || '')}
                    alt={item.product.title}
                    className="w-full h-full object-cover"
                  />
                </Link>
                <div className="flex-1 min-w-0">
                  <Link href={item.product.handle === 'ricekeep' ? '/rice-keep' : `/products/${item.product.handle}`} onClick={onClose}>
                    <p className="mb-1 line-clamp-2 !text-[13px] font-medium !leading-[1.5] text-gray-900 transition-colors hover:text-primary">
                      {item.product.title}
                    </p>
                  </Link>
                  {item.variant && (
                    <p className="text-xs text-gray-500 mb-1">
                      {item.variant}
                    </p>
                  )}
                  {isSubscription && item.subscriptionInterval && (
                    <p className="text-xs mb-1">
                      <span className="inline-block bg-red-50 text-red-600 px-2 py-0.5 rounded font-medium">
                        定期 {SUBSCRIPTION_INTERVAL_LABELS[item.subscriptionInterval]}
                      </span>
                    </p>
                  )}
                  <p className="text-sm font-serif text-gray-600 mb-2">
                    ¥{(item.finalPrice ?? item.product.price).toLocaleString()}
                  </p>
                  {stockErrors[itemKey] && (
                    <p className="text-xs text-red-600 mb-1">
                      {stockErrors[itemKey]}
                    </p>
                  )}
                  <div className="flex items-center gap-3">
                    <div className="flex items-center border border-gray-200">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          onUpdateQuantity(item.product.id, item.quantity - 1, item.variant, item.subscriptionInterval);
                        }}
                        className="w-8 h-8 flex items-center justify-center text-gray-500 hover:text-black transition-colors"
                      >
                        −
                      </button>
                      <span className="w-8 text-center text-sm font-serif">{item.quantity}</span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          const newQuantity = item.quantity + 1;
                          if (isStartSetBenefitLine(item) && startSetPurchase.remaining <= 0) {
                            setStockErrors(prev => ({
                              ...prev,
                              [itemKey]: `初回特典でのお試しセットは、白米・玄米あわせて${START_SET_BENEFIT_LIMIT}セットまでです。`
                            }));
                            setTimeout(() => {
                              setStockErrors(prev => {
                                const newErrors = { ...prev };
                                delete newErrors[itemKey];
                                return newErrors;
                              });
                            }, 3000);
                            return;
                          }
                          const selectedOptions = item.selectedOptions ?? {};
                          const stockCheck = checkStockAvailability(
                            item.product,
                            selectedOptions,
                            newQuantity,
                            0
                          );
                          if (!stockCheck.available) {
                            setStockErrors(prev => ({
                              ...prev,
                              [itemKey]: stockCheck.message || '在庫が不足しています。'
                            }));
                            setTimeout(() => {
                              setStockErrors(prev => {
                                const newErrors = { ...prev };
                                delete newErrors[itemKey];
                                return newErrors;
                              });
                            }, 3000);
                            return;
                          }
                          setStockErrors(prev => {
                            const newErrors = { ...prev };
                            delete newErrors[itemKey];
                            return newErrors;
                          });
                          onUpdateQuantity(item.product.id, newQuantity, item.variant, item.subscriptionInterval);
                        }}
                        className="w-8 h-8 flex items-center justify-center text-gray-500 hover:text-black transition-colors"
                      >
                        +
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        // GA4: カートから削除
                        trackRemoveFromCart([
                          toAnalyticsItem({
                            id: item.product.id,
                            title: item.product.title,
                            price: item.finalPrice ?? item.product.price,
                            quantity: item.quantity,
                            category: item.product.category ?? null,
                            variant: item.variant || undefined,
                            brand: item.purchaseType === 'subscription' ? 'subscription' : 'one_time',
                          }),
                        ]);
                        onRemove(item.product.id, item.variant, item.subscriptionInterval);
                      }}
                      className="p-1 text-gray-400 hover:text-red-500 transition-colors"
                    >
                      <IconTrash className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
              );
            })}
          </div>
          
          <div className="border-t border-gray-200 p-6 space-y-4 bg-white">
            <div className="flex justify-between items-center">
              <span className="text-sm font-medium text-gray-900">合計</span>
              <span className="text-lg font-serif font-bold text-gray-900">
                ¥{total.toLocaleString()}
              </span>
            </div>
            {/* イベントマイル付与予定（送料はチェックアウトで確定するため、ここでは送料0で概算） */}
            {(() => {
              const miles = calculateEarnableMiles(cartItems, 0);
              if (miles <= 0) return null;
              return (
                <div className="rounded bg-yuunagi-soft border border-yuunagi-soft px-3 py-2 text-xs text-yuunagi-ink">
                  この購入で <span className="font-bold">最大 {miles.toLocaleString()} マイル</span> 付与予定
                  <span className="block text-yuunagi-ink mt-0.5">
                    ※ ゲスト購入では付与されません。送料込みでチェックアウト時に確定します。
                  </span>
                </div>
              );
            })()}
            <button
              onClick={handleCheckout}
              disabled={Boolean(purchaseIssue)}
              className="w-full py-3 bg-primary text-white text-sm tracking-widest uppercase hover:bg-gray-800 transition-colors disabled:cursor-not-allowed disabled:bg-gray-300"
            >
              レジに進む
            </button>
            {purchaseIssue && <p className="text-xs leading-relaxed text-red-600">{purchaseIssue}</p>}
            <AcceptedCards />
            <button
              onClick={onClose}
              className="w-full text-sm text-gray-500 hover:text-gray-700 transition-colors"
            >
              買い物を続ける
            </button>
          </div>
        </div>
      )}
    </Drawer>
  );
};

export const MenuDrawer = ({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) => {
  const router = useRouter();

  const navigate = (href: string) => {
    router.push(href);
    onClose();
  };

  const handleLoginClick = () => {
    // ログイン状態に関わらず、マイページに遷移
    // マイページでログインしていない場合は自動的にチェックアウトページにリダイレクトされる
    navigate('/account');
  };

  return (
    <Drawer
      isOpen={isOpen}
      onClose={onClose}
      title=""
      position="right"
      panelClassName="w-1/2 min-w-[175px] max-w-[210px]"
    >
      <div className="flex min-h-full flex-col justify-start gap-0 px-6 pb-6 pt-12 md:min-h-0 md:py-8">
        <nav className="flex flex-col text-[13px] font-medium leading-tight tracking-wide text-gray-800 md:text-sm">
          {/* スマホでは横並びナビが非表示になるため、主要項目もここに残す */}
          <div className="md:hidden">
            <button onClick={() => navigate('/')} className="block w-full py-2.5 text-left transition-colors hover:text-gray-500 md:border-b md:border-gray-100 md:py-4">
              ホーム
            </button>
            {PRIMARY_NAV.map((item) => (
              <button
                key={item.label}
                onClick={() => navigate(item.href)}
                className="block w-full py-2.5 text-left transition-colors hover:text-gray-500 md:border-b md:border-gray-100 md:py-4"
              >
                {item.label}
              </button>
            ))}
          </div>

          {/* ヘッダーと重複しない補助項目だけを表示 */}
          {SECONDARY_NAV.map((item) => (
            <button
              key={item.label}
              onClick={() => navigate(item.href)}
              className="block w-full py-2.5 text-left transition-colors hover:text-gray-500 md:border-b md:border-gray-100 md:py-4"
            >
              {item.label}
            </button>
          ))}

          <button onClick={handleLoginClick} className="block w-full py-2.5 text-left transition-colors hover:text-gray-500 md:border-b md:border-gray-100 md:py-4">
            マイページ
          </button>
          <button onClick={() => navigate('/reviews')} className="block w-full py-2.5 text-left hover:text-gray-500 md:py-4">お客様のレビュー</button>
        </nav>

        <div className="mt-6 flex justify-center gap-8 pt-5 md:mt-8 md:border-t md:border-gray-100 md:pt-8">
          <a
            href="https://www.instagram.com/ikevege_official"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Instagram"
            className="text-primary hover:text-gray-500 transition-colors"
          >
            <IconInstagram className="w-5 h-5" />
          </a>
          <a 
            href="https://www.youtube.com/@ikevege" 
            target="_blank" 
            rel="noopener noreferrer"
            className="text-primary hover:text-gray-500 transition-colors"
          >
            <IconYoutube className="w-5 h-5" />
          </a>
        </div>
      </div>
    </Drawer>
  );
};
