export type ReferrerOption = { id: string; display_name: string; customer_id: string | null };

export const cleanReferrerName = (name: string) => name.trim().replace(/[\s　]+/gu, ' ');
export const referrerNameKey = (name: string) => name.replace(/[\s　]+/gu, '');

export function selectReferrerFields(
  changed: boolean, selected: ReferrerOption | undefined, customerId?: string,
) {
  if (!changed) return {};
  if (customerId && selected?.customer_id === customerId) throw new Error('ご本人を紹介者に指定することはできません。');
  return { directory_referrer_id: selected?.id ?? null, referrer_name: selected?.display_name ?? null, referred_by_customer_id: selected?.customer_id ?? null };
}
