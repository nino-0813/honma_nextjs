import { varieties } from './kgInventory';
import { jstDay, orderShipmentDay, shipmentDay } from './adminShipmentData';
import { advanceShippingDate, intervalToMonths } from './subscriptionShipping';
import { subscriptionOrders } from './subscriptionScope';

type Season = { id: string; harvest_year: number };
const isShipped = (order: any, item: any) => item.shipping_status === 'shipped' || ['shipped', 'delivered'].includes(order.order_status);
export { isShipped };

export function seasonEndMonth(report: any, seasonId: string, variety: string): string | undefined {
  const rule = report.harvest_rules?.find((r: any) => r.season_id === seasonId && r.variety_key === variety);
  if (rule) return rule.end_month.slice(0, 7);
  const season = report.seasons?.find((s: Season) => s.id === seasonId);
  return season ? `${Number(season.harvest_year) + 1}-${variety === 'nikomaru' ? '10' : '09'}` : undefined;
}

function seasonAt(report: any, day: string, variety: string) {
  const month = day.slice(0, 7);
  return (report.seasons || []).find((s: Season) => {
    const end = seasonEndMonth(report, s.id, variety);
    return end && month <= end && month > String(Number(end.slice(0, 4)) - 1) + end.slice(4);
  });
}

function purchaseComponents(report: any, item: any, day: string, forecast: boolean) {
  const options = Object.entries(item.selected_options || {}).sort();
  const spec = report.specs?.find((s: any) => s.product_id === item.product_id &&
    JSON.stringify(Object.entries(s.options || {}).sort()) === JSON.stringify(options));
  if (spec?.excluded) return [];
  if (spec?.components?.length) return spec.components;
  const title = String(item.product_title || '').normalize('NFKC');
  const description = title + ' ' + String(item.variant || '').normalize('NFKC');
  const keys = Object.entries(varieties).filter(([, name]) => description.includes(name));
  const weights = new Set<number>();
  for (const match of description.matchAll(/(\d+(?:\.\d+)?)\s*(kg|g|合)(?:\s*[×x]\s*(\d+)\s*(個|袋|パック))?/gi)) {
    const scale = match[2] === '合' ? 0.15 : match[2].toLowerCase() === 'g' ? 0.001 : 1;
    weights.add(Number(match[1]) * scale * Number(match[3] || 1));
  }
  const [unitKg] = weights;
  if (keys.length !== 1 || weights.size !== 1 || !(unitKg > 0) || /食べ比べ/.test(description)) return null;
  const [variety] = keys[0];
  const stated = title.match(/(?:令和(\d+)|(20\d\d))年産/);
  const season = stated && !forecast ? report.seasons?.find((s: Season) =>
    s.harvest_year === (stated[1] ? 2018 + Number(stated[1]) : Number(stated[2]))) : seasonAt(report, day, variety);
  return season ? [{ season_id: season.id, variety_key: variety, unit_kg: unitKg }] : null;
}

// Supplement the read-only report. Never create inventory movements from estimates.
export function supplementShipmentReport(report: any, orders: any[], contracts: any[], seasonId: string) {
  const snapshots = [...(report.snapshots || [])];
  const slots = [...(report.slots || [])];
  const plans = [...(report.plans || [])];
  const season = report.seasons?.find((s: Season) => s.id === seasonId);
  if (!season) return { ...report, unresolved: 0 };
  const end = Object.keys(varieties).map(k => seasonEndMonth(report, seasonId, k) || '').sort().at(-1) || '';
  const itemSnapshots = new Map<string, any>(snapshots.map(row => [row.item_id, row]));
  const itemSlots = new Map<string, any>(slots.filter(s => s.item_id).map(s => [s.item_id, s]));
  let unresolved = 0;
  const bySubscription = new Map<string, any[]>();
  const byOrderId = new Map(orders.map(order => [order.id, order]));
  for (const order of orders) {
    if (!order.stripe_subscription_id) continue;
    const group = bySubscription.get(order.stripe_subscription_id);
    if (group) group.push(order);
    else bySubscription.set(order.stripe_subscription_id, [order]);
  }
  for (const sub of contracts) {
    let related;
    try {
      const candidates = bySubscription.get(sub.stripe_subscription_id) || [];
      const source = byOrderId.get(sub.metadata?.order_id);
      related = subscriptionOrders(sub, source && !candidates.includes(source) ? [...candidates, source] : candidates);
    } catch { unresolved++; continue; }
    const plan = plans.find(p => p.subscription_id === sub.id);
    const planId = plan?.id || sub.id;
    const planSlots = slots.filter(s => s.plan_id === planId);
    const occupied = new Set<string>();
    const active = ['active', 'trialing', 'past_due', 'unpaid'].includes(sub.status) && !sub.metadata?.pause_collection;
    if (!plan) plans.push({ id: planId, subscription_id: sub.id });
    for (const order of related) {
      const day = order.subscription_shipping_date?.slice(0, 10) || orderShipmentDay(order, sub, related[0]?.id) || '';
      if (day) occupied.add(day);
      for (const item of (order.order_items || []).filter((i: any) => i.is_subscription)) {
        const shipped = isShipped(order, item);
        const snapshot = itemSnapshots.get(item.id);
        if (snapshot?.excluded) continue;
        const linked = itemSlots.get(item.id);
        // Reconcile an unlinked ledger slot with an actual order on the same contract/date.
        const sameDay = planSlots.find(s => !s.item_id && !s.canceled && s.shipping_date === day &&
          plan?.product_id && item.product_id === plan.product_id);
        const slot = linked || sameDay;
        if (sameDay) {
          const index = slots.indexOf(sameDay);
          if (index >= 0) slots.splice(index, 1);
        }
        if (!shipped && (!active || order.order_status === 'cancelled' || slot?.canceled)) continue;
        const components = snapshot?.components || slot?.components || purchaseComponents(report, item, day, false);
        if (!components) { if (!shipped) unresolved++; continue; }
        if (shipped && !snapshot) {
          snapshots.push({ item_id: item.id, quantity: item.quantity, components });
        } else if (!shipped && !linked && day) {
          slots.push({ plan_id: planId, item_id: item.id, shipping_date: day, quantity: item.quantity, components, actual: true });
        } else if (!shipped && !linked) unresolved++;
      }
    }
    if (!active || sub.metadata?.cancel_at_period_end) continue;
    if (plan && !plan.issue && planSlots.length > 0) continue;
    for (const slot of planSlots) if (slot.canceled || slot.item_id) occupied.add(slot.shipping_date);
    const next = shipmentDay(sub);
    const latest = related.filter(o => o.order_status !== 'cancelled').at(-1);
    const current = sub.metadata?.current_product;
    const items = current ? [current] : (latest?.order_items || []).filter((i: any) => i.is_subscription);
    if (!next || !items.length || !(intervalToMonths(sub.interval) || ['weekly','biweekly'].includes(sub.interval))) { unresolved++; continue; }
    const skip = sub.metadata?.skipped_until;
    const skipEnd = skip && /^\d{10}$/.test(String(skip)) ? jstDay(new Date(Number(skip) * 1000)) : String(skip || '').slice(0, 10);
    let day = next;
    while (day.slice(0, 7) <= end) {
      if (!occupied.has(day) && day >= skipEnd) {
        for (const item of items) {
          const pending = sub.metadata?.pending_changes?.product;
          const changed = pending?.effective_shipping_date <= day;
          const product = changed && report.products?.find((p: any) => p.id === pending.product_id);
          if (changed && !product) { unresolved++; continue; }
          const projected = product ? { product_id: product.id, product_title: product.title } : item;
          const components = purchaseComponents(report, projected, day, true);
          if (!components) { unresolved++; continue; }
          slots.push({ plan_id: planId, shipping_date: day, quantity: item.quantity, components, contractEstimate: true });
        }
      }
      const anchor = intervalToMonths(sub.interval) ? day.slice(0, 7) + '-15' : day;
      day = jstDay(advanceShippingDate(new Date(anchor + 'T00:00:00+09:00'), sub.interval));
    }
  }
  return { ...report, snapshots, slots, plans, subscriptions: contracts, unresolved };
}
