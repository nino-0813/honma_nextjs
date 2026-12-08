import type { SupabaseClient } from "@supabase/supabase-js";
import { readAll } from "./loadStoreAnalytics";
import { buildReferralSales, type ReferralRefund } from "./referralMonthly";
import type { ReferralCustomer, ReferralDirectoryEntry } from "./referralAssignments";
import type { ExternalOrderRecord } from "./externalOrderAccounting";
export async function loadReferralMonthly(client: SupabaseClient) {
  const [customers, orders, external, direct, refunds, directory] = await Promise.all([
    readAll<ReferralCustomer>(
      client,
      "customers",
      "id,last_name,first_name,email,referred_by_customer_id,directory_referrer_id,referrer_name",
    ),
    readAll<any>(client, "orders", "*,order_items(*)"),
    readAll<ExternalOrderRecord>(
      client,
      "external_order_records",
      "*",
      "source_key",
    ),
    readAll<any>(client, "referral_manual_sales", "*"),
    readAll<ReferralRefund>(client, "referral_refunds", "*"),
    readAll<ReferralDirectoryEntry>(client, "customer_referrers", "id,display_name,linked_customer_id,archived_at"),
  ]);
  return {
    customers,
    ...buildReferralSales(customers, orders, external, direct, directory),
    refunds,
  };
}
