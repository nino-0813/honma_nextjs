import { purchaseCategories } from './adminCustomerData';
import { shipmentShippingPlan, type ShippingPlanItem } from './shippingRates';

export type RiceCouponLine = ShippingPlanItem & { product: { handle?: string; category?: string; categories?: string[] }; purchaseType?: string };

export function eligibleRiceLine(line: RiceCouponLine, allowed: string[] | null) {
  return (line.purchaseType ?? 'one_time') === 'one_time' && !line.free && line.product.handle !== 'sadonko-donko' &&
    purchaseCategories(line.product).includes('rice') && (allowed === null || allowed.includes(line.product_id));
}

export function riceShippingQuote(lines: RiceCouponLine[], allowed: string[] | null, links: Record<string, string[]>,
  methods: any[], prefecture: string, preferred?: string) {
  if (lines.some(line => line.purchaseType === 'subscription') || !lines.some(line => eligibleRiceLine(line, allowed)))
    throw new Error('このクーポンは送料がかかるお米の単品購入に使えます。');
  const postage = (items: RiceCouponLine[]) => shipmentShippingPlan(items, links, methods, prefecture, preferred).totalCost;
  const shipping = postage(lines);
  const remaining = postage(lines.filter(line => !eligibleRiceLine(line, allowed)));
  const discount = Math.max(0, shipping - remaining);
  if (!discount) throw new Error('この配送条件には値引き対象の送料がありません。');
  return { shipping, discount };
}
