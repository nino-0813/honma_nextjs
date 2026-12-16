import type { CartItem } from '@/types';

export const START_SET_HANDLE = 'start-set';

/** 初回特典（送料無料・10%OFF）で買えるお試しセットの合計数。白米・玄米は合算する。 */
export const START_SET_BENEFIT_LIMIT = 2;

export const START_SET_BENEFIT_NOTICE =
  '初回特典でのご購入は、お一人様2セットまでです。2セットご購入の場合は、1つの配送用ダンボールにまとめてお届けします。';

type Line = Pick<CartItem, 'product' | 'quantity'>;

/**
 * 初回特典が適用されたお試しセットの行か。
 * 商品ページは特典対象者のときだけ isFreeShipping を立ててカートに入れ、
 * サーバー側も同じ判定で価格と送料無料を検証するので、この印を特典適用の目印にする。
 */
export function isStartSetBenefitLine(item: Line): boolean {
  return item.product?.handle === START_SET_HANDLE && Boolean(item.product?.isFreeShipping);
}

export function startSetBenefitQuantity(items: Line[]): number {
  return items.reduce((sum, item) => {
    if (!isStartSetBenefitLine(item)) return sum;
    const quantity = Number(item.quantity);
    return sum + (Number.isInteger(quantity) && quantity > 0 ? quantity : 0);
  }, 0);
}

export function getStartSetPurchaseState(items: Line[]) {
  const inCart = startSetBenefitQuantity(items);
  const issue = inCart > START_SET_BENEFIT_LIMIT
    ? `初回特典でのお試しセットは合計${START_SET_BENEFIT_LIMIT}セットまでです（現在${inCart}セット）。数量を減らしてください。`
    : null;
  return { inCart, remaining: Math.max(0, START_SET_BENEFIT_LIMIT - inCart), issue };
}

/** カートの行を差し替えたとき、特典の合計数が上限を超えるか。 */
export function exceedsStartSetBenefitLimit(items: Line[]): boolean {
  return startSetBenefitQuantity(items) > START_SET_BENEFIT_LIMIT;
}
