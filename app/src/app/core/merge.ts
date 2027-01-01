import { BankTxn, Rec } from './models';

/** Union two record tables by id; for ids present on both sides the later updatedAt (then higher rev) wins. */
export function mergeTable<T extends Rec>(local: T[], remote: T[]): T[] {
  const map = new Map<string, T>();
  for (const r of remote) map.set(r.id, r);
  for (const l of local) {
    const r = map.get(l.id);
    if (!r) { map.set(l.id, l); continue; }
    if (l.updatedAt > r.updatedAt || (l.updatedAt === r.updatedAt && l.rev > r.rev)) map.set(l.id, l);
  }
  return [...map.values()];
}

/**
 * Two devices that import the same statement before syncing create the same bank row under two ids.
 * Keeps one live row per fingerprint and marks the others deleted: the one tagged by hand, else the one
 * tagged automatically, else the one changed last. A description typed on a dropped copy is carried over.
 */
export function dropDuplicateRows(rows: BankTxn[]): BankTxn[] {
  const rank = (t: BankTxn) => (t.status !== 'tagged' ? 0 : t.tagSource === 'manual' ? 2 : 1);
  const groups = new Map<string, BankTxn[]>();
  // two banks can print identical rows, so a row is a duplicate only within its own bank
  for (const t of rows) {
    if (t.deleted || !t.fp) continue;
    const key = `${t.bankLedgerId || 'BANK'}|${t.fp}`;
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(t);
  }
  const changed = new Map<string, BankTxn>();
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    g.sort((a, b) => rank(b) - rank(a) || b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
    const [keep, ...extra] = g;
    const latest = g.reduce((m, t) => (t.updatedAt > m ? t.updatedAt : m), '');
    const typed = g.find(t => t.narration !== t.reference)?.narration;
    if (typed !== undefined && keep.narration === keep.reference) changed.set(keep.id, { ...keep, narration: typed, updatedAt: latest, rev: keep.rev + 1 });
    // stamped no older than any copy, so a device still holding the live copy does not bring it back
    for (const t of extra) changed.set(t.id, { ...t, deleted: true, updatedAt: latest, rev: t.rev + 1 });
  }
  return rows.map(t => changed.get(t.id) ?? t);
}

/** A value written the same way whatever the order of its fields; absent, null and an empty list count as the same. */
export function canon(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().filter(k => o[k] != null && !(Array.isArray(o[k]) && !(o[k] as unknown[]).length))
      .map(k => `${JSON.stringify(k)}:${canon(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v) ?? '';
}

/** Fields that only make sense together: each set is taken from one side whole. */
const TOGETHER = [
  ['status', 'ledgerId', 'flatNo', 'vendorId', 'splits', 'tagSource', 'kind', 'accountId', 'headId'],   // what an entry or bill is for, and for whom
  ['debit', 'credit'],                                                                              // one opening figure
  ['contacts', 'ownerName', 'ownerMobile', 'ownerContact', 'tenantName', 'tenantMobile', 'tenantContact'],   // a flat's contacts and what is read from them
];

/** Two lists kept as JSON text, such as the sub types each of two people added: everything in either. */
function bothLists(theirs: unknown, mine: unknown): unknown {
  try { return JSON.stringify([...new Set([...JSON.parse(String(theirs ?? '[]')), ...JSON.parse(String(mine ?? '[]'))])]); }
  catch { return mine; }
}

/** Both sides changed the record: each keeps what only it changed; where both did, the later stamp decides. */
function mergeRecord<T extends Rec>(base: T, local: T, remote: T): T {
  const [b, l, r] = [base, local, remote] as unknown as Record<string, unknown>[];
  const localLater = local.updatedAt > remote.updatedAt || (local.updatedAt === remote.updatedAt && local.rev > remote.rev);
  const out: Record<string, unknown> = { ...r };
  const fields = [...new Set([...Object.keys(b), ...Object.keys(l), ...Object.keys(r)])];
  // a split entry's shares have to add up to its amount, so then those go together too
  const split = [b, l, r].some(o => (o['splits'] as unknown[] | undefined)?.length);
  const sets = TOGETHER.map((set, i) => i === 0 && split ? [...set, 'amount'] : set);
  const groups = [...sets, ...fields.filter(k => !sets.some(set => set.includes(k))).map(k => [k])];
  const read = (o: Record<string, unknown>, keys: string[]) => canon(keys.map(k => o[k] ?? null));
  for (const g of groups) {
    if (read(l, g) === read(b, g)) continue;                  // not changed here
    if (read(r, g) !== read(b, g) && !localLater) continue;   // changed on both sides, theirs is later
    for (const k of g) out[k] = l[k];
  }
  out['rev'] = Math.max(local.rev, remote.rev);
  out['updatedAt'] = localLater ? local.updatedAt : remote.updatedAt;
  return out as unknown as T;
}

/**
 * Three-way merge of one record list. `base` is what both sides started from, so the side that did not change
 * something gives way, whatever the clocks say.
 */
function mergeFrom<T extends Rec>(base: T[], local: T[], remote: T[]): T[] {
  const was = new Map(base.map(r => [r.id, r]));
  const map = new Map(remote.map(r => [r.id, r]));
  for (const l of local) {
    const r = map.get(l.id), b = was.get(l.id), untouched = !!b && canon(b) === canon(l);
    if (!r) { if (!untouched) map.set(l.id, l); continue; }   // untouched here and gone there: it was removed (a restore)
    if (untouched) continue;
    if (b) map.set(l.id, canon(b) === canon(r) ? l : mergeRecord(b, l, r));
    else if (l.updatedAt > r.updatedAt || (l.updatedAt === r.updatedAt && l.rev > r.rev)) map.set(l.id, l);
  }
  return [...map.values()];
}

/**
 * Merge two documents that consist of arrays of records plus plain fields, given the copy `base` both started from.
 * Without a base: arrays merge by id and the later stamp wins, other fields: local wins.
 */
export function mergeDoc<T extends object>(local: T, remote: T, base?: T): T {
  const out: Record<string, unknown> = { ...(remote as Record<string, unknown>) };
  const from = base as Record<string, unknown> | undefined;
  for (const [k, v] of Object.entries(local)) {
    const rv = (remote as Record<string, unknown>)[k], bv = from?.[k];
    if (Array.isArray(v) && Array.isArray(rv)) out[k] = Array.isArray(bv) ? mergeFrom(bv as Rec[], v as Rec[], rv as Rec[]) : mergeTable(v as Rec[], rv as Rec[]);
    else if (v && rv && typeof v === 'object' && !Array.isArray(v)) {
      const merged: Record<string, unknown> = { ...(rv as object) };
      for (const [key, value] of Object.entries(v as Record<string, unknown>))
        if (!bv || canon(value) !== canon((bv as Record<string, unknown>)[key])) {   // only what was changed here
          merged[key] = key === 'partySubTypes' ? bothLists(merged[key], value) : value;
        }
      out[k] = merged;
    } else out[k] = v;
  }
  if (Array.isArray(out['bankTxns'])) out['bankTxns'] = dropDuplicateRows(out['bankTxns'] as BankTxn[]);
  return out as T;
}
