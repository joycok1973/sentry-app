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
  for (const t of rows) if (!t.deleted && t.fp) (groups.get(t.fp) ?? groups.set(t.fp, []).get(t.fp)!).push(t);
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

/** Merge two documents that consist of arrays of records plus plain fields. Arrays merge by id, other fields: local wins. */
export function mergeDoc<T extends object>(local: T, remote: T): T {
  const out: Record<string, unknown> = { ...(remote as Record<string, unknown>) };
  for (const [k, v] of Object.entries(local)) {
    const rv = (remote as Record<string, unknown>)[k];
    if (Array.isArray(v) && Array.isArray(rv)) out[k] = mergeTable(v as Rec[], rv as Rec[]);
    else if (v && rv && typeof v === 'object' && !Array.isArray(v)) out[k] = { ...(rv as object), ...(v as object) };
    else out[k] = v;
  }
  if (Array.isArray(out['bankTxns'])) out['bankTxns'] = dropDuplicateRows(out['bankTxns'] as BankTxn[]);
  return out as T;
}
