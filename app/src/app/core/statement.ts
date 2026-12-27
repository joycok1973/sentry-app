import { Line } from './models';

export interface StmtRow {
  date: string; ref: Line['ref']; refId: string; reference: string; narration: string;
  contraId?: string; flatNo?: string; dr: number; cr: number; run: number;
  pending?: number;   // flat statements: part of this bill still unpaid
}
export interface Statement { opening: number; rows: StmtRow[]; totalDr: number; totalCr: number; closing: number; }

/** Ledger statement for one account (optionally one flat) between two dates, with brought-forward balance and running balance. */
export function buildStatement(lines: Line[], ledgerId: string, from: string, to: string, flatNo?: string): Statement {
  const mine = lines.filter(l => l.ledgerId === ledgerId && (!flatNo || l.flatNo === flatNo));
  const opening = mine.filter(l => l.date < from).reduce((s, l) => s + l.dr - l.cr, 0);
  let run = opening, totalDr = 0, totalCr = 0;
  const rows = mine.filter(l => l.date >= from && l.date <= to)
    .map((l, i) => ({ l, i }))
    .sort((a, b) => a.l.date.localeCompare(b.l.date) || a.i - b.i)
    .map(({ l }): StmtRow => {
      run += l.dr - l.cr; totalDr += l.dr; totalCr += l.cr;
      return { date: l.date, ref: l.ref, refId: l.refId, reference: l.reference ?? '', narration: l.narration, contraId: l.contraId, flatNo: l.flatNo, dr: l.dr, cr: l.cr, run };
    });
  return { opening, rows, totalDr, totalCr, closing: run };
}

/** Marks each bill row of a flat statement with what is still unpaid on it (payments clear the oldest bill first). */
export function markPending(st: Statement, lines: Line[], flatNo: string, to: string): Statement {
  const mine = lines.filter(l => l.ledgerId === 'MAINT_RECV' && l.flatNo === flatNo && l.date <= to);
  let credit = mine.reduce((s, l) => s + l.cr, 0);
  const left = new Map<string, number>();
  mine.map((l, i) => ({ l, i })).filter(x => x.l.dr > 0).sort((a, b) => a.l.date.localeCompare(b.l.date) || a.i - b.i)
    .forEach(({ l }) => { const paid = Math.min(credit, l.dr); credit -= paid; left.set(l.refId + '|' + l.date, l.dr - paid); });
  return { ...st, rows: st.rows.map(r => r.dr > 0 ? { ...r, pending: left.get(r.refId + '|' + r.date) ?? 0 } : r) };
}

export interface PendingItem { date: string; narration: string; reference: string; billed: number; paid: number; pending: number; }

/** Splits a flat's outstanding into its individual bills: payments and advances are applied to the oldest bill first. */
export function pendingBreakdown(lines: Line[], flatNo: string, to: string): { items: PendingItem[]; advance: number } {
  const mine = lines.filter(l => l.ledgerId === 'MAINT_RECV' && l.flatNo === flatNo && l.date <= to);
  const bills = mine.filter(l => l.dr > 0).sort((a, b) => a.date.localeCompare(b.date));
  let credit = mine.reduce((s, l) => s + l.cr, 0);
  const items: PendingItem[] = [];
  for (const b of bills) {
    const paid = Math.min(credit, b.dr); credit -= paid;
    if (b.dr - paid > 0) items.push({ date: b.date, narration: b.narration, reference: b.reference ?? '', billed: b.dr, paid, pending: b.dr - paid });
  }
  return { items, advance: credit };
}
