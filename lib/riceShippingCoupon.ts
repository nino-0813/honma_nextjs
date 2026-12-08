import { purchaseCategories } from './adminCustomerData';
import { singlePurchaseShippingPlan, type ShippingPlanItem } from './shippingRates';

export type RiceCouponLine = ShippingPlanItem & { product: { handle?: string; category?: string; categories?: string[] }; purchaseType?: string };

export function isRiceProduct(product: RiceCouponLine['product']) {
  return product.handle !== 'sadonko-donko' && purchaseCategories(product).includes('rice');
}

export function eligibleRiceLine(line: RiceCouponLine, allowed: string[] | null) {
  return (line.purchaseType ?? 'one_time') === 'one_time' && !line.free && isRiceProduct(line.product) &&
    (allowed === null || allowed.includes(line.product_id));
}

export const RICE_POSTAGE_DISCOUNT_LABEL = 'お米の単品送料の値引き';

export function riceShippingDiscount(lines: { item: RiceCouponLine; cost: number }[], allowed: string[] | null) {
  const eligible = lines.filter(line => eligibleRiceLine(line.item, allowed));
  if (!eligible.length) throw new Error('このクーポンは送料がかかるお米の単品購入に使えます。');
  const discount = eligible.reduce((sum, line) => sum + line.cost, 0);
  if (!discount) throw new Error('この配送条件には値引き対象の送料がありません。');
  return discount;
}

export function riceShippingQuote(lines: RiceCouponLine[], allowed: string[] | null, links: Record<string, string[]>,
  methods: any[], prefecture: string, preferred?: string) {
  if (lines.some(line => line.purchaseType === 'subscription')) throw new Error('このクーポンはお米の単品購入に使えます。');
  const plan = singlePurchaseShippingPlan(lines, links, methods, prefecture, preferred);
  return { shipping: plan.totalCost, discount: riceShippingDiscount(plan.lines, allowed) };
}
