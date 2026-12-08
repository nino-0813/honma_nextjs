import { customerFullName } from "./adminCustomerData";
import { referrerNameKey } from "./customerReferrers";

export type ReferralCustomer = {
  id: string;
  first_name?: string | null;
  last_name?: string | null;
  email?: string | null;
  referrer_name?: string | null;
  referred_by_customer_id?: string | null;
  directory_referrer_id?: string | null;
};

export type ReferralDirectoryEntry = {
  id: string;
  display_name: string;
  linked_customer_id: string | null;
  archived_at: string | null;
};

function indexName(index: Map<string, Set<string>>, name: string, id: string) {
  const key = referrerNameKey(name);
  if (!key) return;
  const ids = index.get(key);
  if (ids) ids.add(id);
  else index.set(key, new Set([id]));
}

function onlyId(ids?: Set<string>) {
  return ids?.size === 1 ? ids.values().next().value : undefined;
}

export function resolveReferralAssignments(customers: ReferralCustomer[], directory: ReferralDirectoryEntry[]) {
  const crmNames = new Map<string, Set<string>>();
  for (const c of customers) {
    indexName(crmNames, [c.last_name, c.first_name].join(" "), c.id);
  }

  // A directory entry remains identifiable after a rename or removal. Map URL referrals
  // to the active entry for the same CRM customer, or their sole archived entry.
  const directoriesByCrm = new Map<string, ReferralDirectoryEntry[]>();
  const byId = new Map<string, { id: string; name: string; archived: boolean }>();
  const namedIds = new Map<string, Set<string>>();
  for (const entry of directory) {
    const id = "directory:" + entry.id;
    byId.set(id, { id, name: entry.display_name, archived: !!entry.archived_at });
    indexName(namedIds, entry.display_name, id);
    const crmId = entry.linked_customer_id ??
      (!entry.archived_at ? onlyId(crmNames.get(referrerNameKey(entry.display_name))) : undefined);
    if (crmId) {
      const entries = directoriesByCrm.get(crmId) ?? [];
      entries.push(entry);
      directoriesByCrm.set(crmId, entries);
    }
  }
  const reportIdByCrm = new Map<string, string>();
  for (const c of customers) {
    const entries = directoriesByCrm.get(c.id) ?? [];
    const active = entries.filter(entry => !entry.archived_at);
    const candidates = active.length ? active : entries;
    const id = candidates.length === 1 ? "directory:" + candidates[0].id : c.id;
    reportIdByCrm.set(c.id, id);
    if (id === c.id) byId.set(id, { id, name: customerFullName(c), archived: false });
    indexName(namedIds, [c.last_name, c.first_name].join(" "), id);
  }

  const referrerByCustomer = new Map<string, string>();
  const issues: { key: string; reason: string }[] = [];
  for (const c of customers) {
    let id: string | undefined;
    if (c.directory_referrer_id) {
      id = "directory:" + c.directory_referrer_id;
    } else if (c.referred_by_customer_id) {
      id = reportIdByCrm.get(c.referred_by_customer_id);
    } else {
      const key = referrerNameKey(c.referrer_name ?? "");
      if (!key) continue;
      const candidates = namedIds.get(key);
      if (candidates && candidates.size > 1) {
        issues.push({ key: c.id, reason: `顧客「${customerFullName(c)}」の紹介者「${c.referrer_name}」は同姓同名のため特定できません。顧客リストで紹介者を選び直してください。` });
        continue;
      }
      id = onlyId(candidates);
      if (id && id === reportIdByCrm.get(c.id)) {
        issues.push({ key: c.id, reason: `顧客「${customerFullName(c)}」と紹介者が同じ氏名です。顧客リストで紹介者を確認してください。` });
        continue;
      }
    }
    if (id && byId.has(id)) referrerByCustomer.set(c.id, id);
    else issues.push({ key: c.id, reason: `顧客「${customerFullName(c)}」の紹介者を照合できません。顧客リストの紹介者氏名を確認してください。` });
  }

  const referrers = [...new Set(referrerByCustomer.values())].map(id => {
    const person = byId.get(id)!;
    const duplicates = namedIds.get(referrerNameKey(person.name));
    let label = person.name;
    if (person.archived) label += "（削除済み）";
    if (duplicates && duplicates.size > 1) label += `［${id.replace(/^directory:/, "").slice(0, 8)}］`;
    return { id, label };
  }).sort((a, b) => a.label.localeCompare(b.label, "ja"));
  return { referrers, referrerByCustomer, issues };
}
