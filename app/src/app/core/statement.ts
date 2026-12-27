import { Line } from './models';

export interface StmtRow {
  date: string; ref: Line['ref']; refId: string; reference: string; narration: string;
  contraId?: string; flatNo?: string; dr: number; cr: number; run: number;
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
