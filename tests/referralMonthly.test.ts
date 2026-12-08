// @vitest-environment node
import { expect, it } from "vitest";
import {
  buildReferralSales,
  referralMonthly,
  type ReferralSale,
} from "../lib/referralMonthly";
const customers = [
  { id: "c", email: "a@example.invalid", referred_by_customer_id: "r" },
  { id: "r", email: "r@example.invalid" },
];
const order = {
  id: "o",
  order_number: "ORD-fixture",
  email: "a@example.invalid",
  created_at: "2026-09-30T16:00:00Z",
  payment_status: "paid",
  subtotal: 1000,
  shipping_cost: 100,
  total: 1000,
  discount_amount: 100,
  order_items: [
    { line_total: 600, is_subscription: false },
    { line_total: 400, is_subscription: true },
  ],
};
it("excludes shipping and allocates merchandise discount exactly across mixed single/subscription rates", () => {
  const { sales, issues } = buildReferralSales(customers, [order], [], []);
  expect(issues).toHaveLength(0);
  expect(sales.map((s) => [s.category, s.amount])).toEqual([
    ["web_single", 540],
    ["web_subscription", 360],
  ]);
  const result = referralMonthly("2026-10", sales, []);
  expect(result.totalSales).toBe(900);
  expect(result.totalCommission).toBe(99);
  expect(referralMonthly("2026-09", sales, []).totalSales).toBe(0);
});
it("keeps merchandise revenue intact when only rice postage was discounted", () => {
  const sale = { ...order, subtotal: 1000, shipping_cost: 1800, discount_amount: 1100,
    total: 1700, coupon_discount_type: "free_shipping", order_items: [{ line_total: 1000, is_subscription: false }] };
  const { sales, issues } = buildReferralSales(customers, [sale], [], []);
  expect(issues).toHaveLength(0);
  expect(sales[0].amount).toBe(1000);
});
it("retains original sales month, subtracts merchandise refund only in refund month, and ignores repeated refund IDs", () => {
  const { sales } = buildReferralSales(customers, [order], [], []);
  const refunds = [
    {
      id: "re1",
      sale_key: sales[0].key,
      refunded_on: "2026-11-02",
      merchandise_yen: 100,
      external_reference: "re_fixture",
    },
  ];
  expect(referralMonthly("2026-10", sales, refunds).netSales).toBe(900);
  const result = referralMonthly("2026-11", sales, [...refunds, ...refunds]);
  expect(result.netSales).toBe(-100);
  expect(result.totalCommission).toBe(-15);
});
it("does not use a mismatched recurring invoice total or ambiguous customer identity", () => {
  expect(
    buildReferralSales(customers, [{ ...order, total: 2000 }], [], []).sales,
  ).toEqual([]);
  expect(
    buildReferralSales(
      [...customers, { id: "other", email: "a@example.invalid" }],
      [order],
      [],
      [],
    ).issues.length,
  ).toBe(1);
});
it("rounds monthly by category, not per order, and sums each referrer separately", () => {
  const sales: ReferralSale[] = [1, 2].map((n) => ({
    key: String(n),
    date: "2026-10-01",
    customerId: "c",
    referrerId: "r",
    category: "web_single",
    amount: 3,
    label: "fixture",
  }));
  expect(referralMonthly("2026-10", sales, []).totalCommission).toBe(1);
  sales[1].referrerId = "r2";
  expect(referralMonthly("2026-10", sales, []).totalCommission).toBe(0);
});
it("excludes tabechoku and unresolved portal financial basis, includes verified direct orders", () => {
  const record: any = {
    source: "rice_tabechoku",
    customer_id: "c",
    merchandise_yen: 1000,
    payload: { status: "active" },
  };
  expect(buildReferralSales(customers, [], [record], []).sales).toEqual([]);
  record.source = "rice_satofuru";
  record.source_key = "fixture";
  expect(buildReferralSales(customers, [], [record], []).issues).toHaveLength(
    1,
  );
  expect(
    referralMonthly(
      "2026-10",
      buildReferralSales(
        customers,
        [],
        [],
        [
          {
            id: "d",
            customer_id: "c",
            sold_on: "2026-10-01",
            merchandise_yen: 1000,
            reference: "direct",
          },
        ],
      ).sales,
      [],
    ).totalCommission,
  ).toBe(200);
});
it("detects duplicate payment orders and over-refunds instead of silently counting them", () => {
  expect(
    buildReferralSales(
      customers,
      [
        { ...order, payment_intent_id: "pi_a" },
        { ...order, id: "o2", payment_intent_id: "pi_a" },
      ],
      [],
      [],
    ).sales,
  ).toEqual([]);
  const { sales } = buildReferralSales(customers, [order], [], []);
  const result = referralMonthly("2026-10", sales, [
    {
      id: "x",
      sale_key: sales[0].key,
      refunded_on: "2026-10-02",
      merchandise_yen: 1000,
      external_reference: "re_x",
    },
  ]);
  expect(result.totalRefunds).toBe(0);
  expect(result.issues).toHaveLength(1);
});

it("groups URL, directory and previously typed names once across lists, sales, commissions and refunds", () => {
  const people = [
    { id: "r", last_name: "紹介", first_name: "太郎" },
    { id: "url", referred_by_customer_id: "r" },
    { id: "typed", referrer_name: "紹介太郎", email: order.email },
    { id: "spaced", referrer_name: "  紹介　 太郎  " },
    { id: "both", directory_referrer_id: "entry", referred_by_customer_id: "r", referrer_name: "紹介 太郎" },
    { id: "unrelated" },
  ];
  const directory = [{ id: "entry", display_name: "紹介 太郎", archived_at: null, linked_customer_id: null }];
  const direct = (id: string) => ({ id, customer_id: id, merchandise_yen: 1000, sold_on: "2026-10-01", reference: id });
  const payload = { status: "active", product: "米", date: "2026-10-03", inventoryReady: true };
  const external = { source: "rice_satofuru", source_key: "outside", customer_id: "spaced", merchandise_yen: 2000,
    payload, finance_payload: payload } as any;
  const result = buildReferralSales(people, [order], [external], [direct("url"), direct("both")], directory);
  expect(result.issues).toEqual([]);
  expect(result.referrers).toEqual([{ id: "directory:entry", label: "紹介 太郎" }]);
  expect([...result.referrerByCustomer.keys()]).toEqual(["url","typed","spaced","both"]);
  const refund = { id: "refund", sale_key: "ec:o:web_single", refunded_on: "2026-10-09",
    merchandise_yen: 100, external_reference: "refund" };
  const report = referralMonthly("2026-10", result.sales, [refund], result.referrers[0].id);
  expect(report.totalSales).toBe(4900);
  expect(report.totalCommission).toBe(884);
  expect(report.details).toHaveLength(5);
  expect(referralMonthly("2026-10", result.sales, [refund]).totalCommission).toBe(report.totalCommission);
});

it("resolves registry-only and CRM-only names and keeps missing or ambiguous matches visible for review", () => {
  const people = [
    { id: "crm", last_name: "顧客", first_name: "紹介" }, { id: "a", referrer_name: "顧客紹介" },
    { id: "b", referrer_name: "名簿　紹介" }, { id: "missing", referrer_name: "不明" },
    { id: "self", last_name: "本人", first_name: "のみ", referrer_name: "本人のみ" },
    { id: "r1", last_name: "同", first_name: "名" }, { id: "r2", last_name: "同", first_name: "名" },
    { id: "unclear", referrer_name: "同名" }, { id: "known", referred_by_customer_id: "r2", referrer_name: "同名" },
  ];
  const dir = [{ id:"d", display_name:"名簿 紹介", linked_customer_id:null, archived_at:null }];
  const result = buildReferralSales(people, [], [], [], dir);
  expect([...result.referrerByCustomer]).toEqual([["a","crm"],["b","directory:d"],["known","r2"]]);
  expect(result.issues.map(i => i.key)).toEqual(["missing","self","unclear"]);
});

it("separates archived and re-registered names while preserving explicit identities after a correction", () => {
  const people = [
    {id: "r", last_name: "旧", first_name: "表記"}, {id: "url", referred_by_customer_id: "r"},
    {id: "past", directory_referrer_id: "old", referrer_name:"訂正済"}, {id:"new",directory_referrer_id:"active"},
    {id:"ambiguous",referrer_name:"訂 正済"}, {id:"alias",referrer_name:"旧表記"},
  ];
  const dir = [
    {id:"old",display_name:"訂正済",linked_customer_id:"r",archived_at:"2026-11-01"},
    {id:"active",display_name:"訂正済",linked_customer_id:null,archived_at:null},
  ];
  const result = buildReferralSales(people, [], [], [], dir);
  expect([...result.referrerByCustomer]).toEqual([["url","directory:old"],["past","directory:old"],["new","directory:active"],["alias","directory:old"]]);
  expect(result.issues.map(i=>i.key)).toEqual(["ambiguous"]);
});
