import { Rec } from './models';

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

/** Merge two documents that consist of arrays of records plus plain fields. Arrays merge by id, other fields: local wins. */
export function mergeDoc<T extends object>(local: T, remote: T): T {
  const out: Record<string, unknown> = { ...(remote as Record<string, unknown>) };
  for (const [k, v] of Object.entries(local)) {
    const rv = (remote as Record<string, unknown>)[k];
    if (Array.isArray(v) && Array.isArray(rv)) out[k] = mergeTable(v as Rec[], rv as Rec[]);
    else if (v && rv && typeof v === 'object' && !Array.isArray(v)) out[k] = { ...(rv as object), ...(v as object) };
    else out[k] = v;
  }
  return out as T;
}
