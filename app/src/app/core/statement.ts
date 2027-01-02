import { Line } from './models';

export interface StmtRow {
  date: string; ref: Line['ref']; refId: string; reference: string; narration: string;
  contraId?: string; flatNo?: string; dr: number; cr: number; run: number;
  pending?: number;   // worked out oldest bill first, used only to suggest marks
  mark?: { status: 'paid' | 'part' | 'pending'; note: string };   // from the reconciliation
}
export interface Statement { opening: number; rows: StmtRow[]; totalDr: number; totalCr: number; closing: number; }

/** One flat, or several read as one account: an owner of more than one flat usually pays for them together. */
export type Flats = string | string[];
const among = (flats: Flats) => { const set = new Set(([] as string[]).concat(flats)); return (l: Line) => !!l.flatNo && set.has(l.flatNo); };

/** Ledger statement for one account (optionally only some flats) between two dates, with brought-forward balance and running balance. */
export function buildStatement(lines: Line[], ledgerId: string, from: string, to: string, flats?: Flats): Statement {
  const wanted = flats?.length ? among(flats) : null;
  const several = Array.isArray(flats) && flats.length > 1;   // then each line says which flat it is
  const mine = lines.filter(l => l.ledgerId === ledgerId && (!wanted || wanted(l)));
  const opening = mine.filter(l => l.date < from).reduce((s, l) => s + l.dr - l.cr, 0);
  let run = opening, totalDr = 0, totalCr = 0;
  const rows = mine.filter(l => l.date >= from && l.date <= to)
    .map((l, i) => ({ l, i }))
    .sort((a, b) => a.l.date.localeCompare(b.l.date) || a.i - b.i)
    .map(({ l }): StmtRow => {
      run += l.dr - l.cr; totalDr += l.dr; totalCr += l.cr;
      return { date: l.date, ref: l.ref, refId: l.refId, reference: l.reference ?? '', narration: several ? `${l.flatNo} · ${l.narration}` : l.narration, contraId: l.contraId, flatNo: l.flatNo, dr: l.dr, cr: l.cr, run };
    });
  return { opening, rows, totalDr, totalCr, closing: run };
}

export interface PendingItem { date: string; narration: string; reference: string; billed: number; paid: number; pending: number; }

/** Splits a flat's outstanding into its individual bills: payments and advances are applied to the oldest bill first. */
export function pendingBreakdown(lines: Line[], flats: Flats, to: string): { items: PendingItem[]; advance: number } {
  const wanted = among(flats);
  const mine = lines.filter(l => l.ledgerId === 'MAINT_RECV' && wanted(l) && l.date <= to);
  const bills = mine.filter(l => l.dr > 0).sort((a, b) => a.date.localeCompare(b.date));
  let credit = mine.reduce((s, l) => s + l.cr, 0);
  const items: PendingItem[] = [];
  for (const b of bills) {
    const paid = Math.min(credit, b.dr); credit -= paid;
    if (b.dr - paid > 0) items.push({ date: b.date, narration: b.narration, reference: b.reference ?? '', billed: b.dr, paid, pending: b.dr - paid });
  }
  return { items, advance: credit };
}

export interface Payment { date: string; reference: string; narration: string; flats: string[]; parts: { flat: string; amount: number }[]; amount: number; }

/**
 * The payments that paid anything for these flats, by bank or by hand, each one line at its full amount, as the bank
 * shows it: also the part of it that went to other flats. `totals` gives the full amount by entry where the lines do
 * not hold all of it, as for a flat owner, who is sent only their own flats' shares.
 */
export function payments(lines: Line[], flats: Flats, from: string, to: string, totals?: Record<string, number>): Payment[] {
  const wanted = among(flats);
  const received = lines.filter(l => l.ledgerId === 'MAINT_RECV' && (l.ref === 'bank' || l.ref === 'manual') && l.cr > 0 && !!l.flatNo && l.date >= from && l.date <= to);
  const keyOf = (l: Line) => `${l.ref}|${l.refId}`;
  const found = new Map<string, Payment>(received.filter(wanted).map(l =>
    [keyOf(l), { date: l.date, reference: l.reference ?? '', narration: l.narration.replace(/ \(flat [^()]*\)$/, ''), flats: [], parts: [], amount: 0 }]));
  for (const l of received) {
    const p = found.get(keyOf(l));
    if (!p) continue;
    p.amount += l.cr;
    const part = p.parts.find(x => x.flat === l.flatNo);
    if (part) part.amount += l.cr; else p.parts.push({ flat: l.flatNo!, amount: l.cr });
  }
  return [...found].map(([key, p]) => {
    p.parts.sort((a, b) => a.flat.localeCompare(b.flat, undefined, { numeric: true }));
    return { ...p, flats: p.parts.map(x => x.flat), amount: totals?.[key.slice(key.indexOf('|') + 1)] ?? p.amount };
  }).sort((a, b) => a.date.localeCompare(b.date));
}
