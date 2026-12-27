import { FyData, Flat, Ledger, Line, Master } from './models';

export const SYS = { BANK: 'BANK', CASH: 'CASH', RECV: 'MAINT_RECV', INC: 'MAINT_INC', SUSP: 'SUSPENSE', FUND: 'FUND' };

/** Derives every double-entry journal line from the source records. Nothing here is stored. */
export function buildLines(master: Master, fy: FyData, fyFrom: string): Line[] {
  const out: Line[] = [];
  const bank = master.bankAccounts.find(b => !b.deleted)?.ledgerId ?? SYS.BANK;
  const live = <T extends { deleted?: boolean }>(a: T[]) => a.filter(x => !x.deleted);

  // opening balances (ledger-wise and flat-wise dues), with the difference parked in the General Fund
  let dr = 0, cr = 0;
  for (const o of live(fy.openingBalances)) {
    out.push({ date: fyFrom, ledgerId: o.ledgerId, flatNo: o.flatNo, dr: o.debit, cr: o.credit, ref: 'opening', refId: o.id, narration: 'Opening balance' });
    dr += o.debit; cr += o.credit;
  }
  if (dr !== cr) {
    out.push({ date: fyFrom, ledgerId: SYS.FUND, dr: dr < cr ? cr - dr : 0, cr: dr > cr ? dr - cr : 0, ref: 'opening', refId: 'balancing', narration: 'Opening balancing figure' });
  }

  for (const t of live(fy.bankTxns)) {
    const l = t.status === 'tagged' && t.ledgerId ? t.ledgerId : SYS.SUSP;
    const flatNo = t.status === 'tagged' ? t.flatNo : undefined;
    if (t.credit) {
      out.push({ date: t.date, ledgerId: bank, dr: t.credit, cr: 0, ref: 'bank', refId: t.id, narration: t.narration });
      out.push({ date: t.date, ledgerId: l, flatNo, dr: 0, cr: t.credit, ref: 'bank', refId: t.id, narration: t.narration });
    }
    if (t.debit) {
      out.push({ date: t.date, ledgerId: l, flatNo, dr: t.debit, cr: 0, ref: 'bank', refId: t.id, narration: t.narration });
      out.push({ date: t.date, ledgerId: bank, dr: 0, cr: t.debit, ref: 'bank', refId: t.id, narration: t.narration });
    }
  }
  for (const m of live(fy.manualTxns)) {
    const pay = m.mode === 'cash' ? SYS.CASH : bank;
    const inc = m.type === 'income';
    out.push({ date: m.date, ledgerId: pay, dr: inc ? m.amount : 0, cr: inc ? 0 : m.amount, ref: 'manual', refId: m.id, narration: m.narration });
    out.push({ date: m.date, ledgerId: m.ledgerId, flatNo: m.flatNo, dr: inc ? 0 : m.amount, cr: inc ? m.amount : 0, ref: 'manual', refId: m.id, narration: m.narration });
  }
  for (const d of live(fy.demands)) {
    out.push({ date: d.month + '-01', ledgerId: SYS.RECV, flatNo: d.flatNo, dr: d.amount, cr: 0, ref: 'demand', refId: d.id, narration: 'Maintenance ' + d.month });
    out.push({ date: d.month + '-01', ledgerId: SYS.INC, dr: 0, cr: d.amount, ref: 'demand', refId: d.id, narration: 'Maintenance ' + d.month });
  }
  return out;
}

export interface TbRow { ledger: Ledger; dr: number; cr: number; }
export interface TrialBalance { rows: TbRow[]; totalDr: number; totalCr: number; }

/** Closing balances of all ledgers on or before `to` (opening included). */
export function trialBalance(master: Master, lines: Line[], to: string): TrialBalance {
  const net = new Map<string, number>();
  for (const l of lines) if (l.date <= to) net.set(l.ledgerId, (net.get(l.ledgerId) ?? 0) + l.dr - l.cr);
  const rows: TbRow[] = [];
  for (const led of master.ledgers.filter(x => !x.deleted)) {
    const n = net.get(led.id) ?? 0;
    if (n === 0) continue;
    rows.push({ ledger: led, dr: n > 0 ? n : 0, cr: n < 0 ? -n : 0 });
  }
  const order = ['asset', 'liability', 'fund', 'income', 'expense'];
  rows.sort((a, b) => order.indexOf(a.ledger.type) - order.indexOf(b.ledger.type) || a.ledger.name.localeCompare(b.ledger.name));
  return { rows, totalDr: rows.reduce((s, r) => s + r.dr, 0), totalCr: rows.reduce((s, r) => s + r.cr, 0) };
}

export interface Group { name: string; rows: { ledger: Ledger; amount: number }[]; total: number; }
export interface Pnl { income: Group[]; expense: Group[]; totalIncome: number; totalExpense: number; surplus: number; }

/** Income & Expenditure for movement between from..to (opening lines excluded). */
export function incomeExpenditure(master: Master, lines: Line[], from: string, to: string): Pnl {
  const net = new Map<string, number>();
  for (const l of lines) if (l.ref !== 'opening' && l.date >= from && l.date <= to) net.set(l.ledgerId, (net.get(l.ledgerId) ?? 0) + l.dr - l.cr);
  const mk = (type: 'income' | 'expense'): Group[] => {
    const groups = new Map<string, Group>();
    for (const led of master.ledgers.filter(x => !x.deleted && x.type === type)) {
      const n = net.get(led.id) ?? 0;
      const amount = type === 'income' ? -n : n;
      if (amount === 0) continue;
      const g = groups.get(led.group) ?? groups.set(led.group, { name: led.group, rows: [], total: 0 }).get(led.group)!;
      g.rows.push({ ledger: led, amount }); g.total += amount;
    }
    return [...groups.values()];
  };
  const income = mk('income'), expense = mk('expense');
  const ti = income.reduce((s, g) => s + g.total, 0), te = expense.reduce((s, g) => s + g.total, 0);
  return { income, expense, totalIncome: ti, totalExpense: te, surplus: ti - te };
}

export interface BalanceSheet { assets: Group[]; liabilities: Group[]; totalAssets: number; totalLiabilities: number; surplus: number; }

export function balanceSheet(master: Master, lines: Line[], fyFrom: string, to: string): BalanceSheet {
  const net = new Map<string, number>();
  for (const l of lines) if (l.date <= to) net.set(l.ledgerId, (net.get(l.ledgerId) ?? 0) + l.dr - l.cr);
  const side = (types: string[], sign: 1 | -1): Group[] => {
    const groups = new Map<string, Group>();
    for (const led of master.ledgers.filter(x => !x.deleted && types.includes(x.type))) {
      const n = (net.get(led.id) ?? 0) * sign;
      if (n === 0) continue;
      const g = groups.get(led.group) ?? groups.set(led.group, { name: led.group, rows: [], total: 0 }).get(led.group)!;
      g.rows.push({ ledger: led, amount: n }); g.total += n;
    }
    return [...groups.values()];
  };
  const assets = side(['asset'], 1);
  const liabilities = side(['liability', 'fund'], -1);
  const p = incomeExpenditure(master, lines, fyFrom, to);
  const ta = assets.reduce((s, g) => s + g.total, 0);
  const tl = liabilities.reduce((s, g) => s + g.total, 0) + p.surplus;
  return { assets, liabilities, totalAssets: ta, totalLiabilities: tl, surplus: p.surplus };
}

export interface FlatOutstanding { flat: Flat; opening: number; demanded: number; received: number; outstanding: number; monthsDue: number; }

export function flatOutstanding(master: Master, lines: Line[], to: string): FlatOutstanding[] {
  const out: FlatOutstanding[] = [];
  for (const flat of master.flats.filter(f => !f.deleted && f.active)) {
    let opening = 0, demanded = 0, received = 0;
    for (const l of lines) {
      if (l.ledgerId !== SYS.RECV || l.flatNo !== flat.flatNo || l.date > to) continue;
      if (l.ref === 'opening') opening += l.dr - l.cr;
      else if (l.ref === 'demand') demanded += l.dr - l.cr;
      else received += l.cr - l.dr;
    }
    const outstanding = opening + demanded - received;
    out.push({ flat, opening, demanded, received, outstanding, monthsDue: flat.monthlyMaintenance ? outstanding / flat.monthlyMaintenance : 0 });
  }
  return out.sort((a, b) => a.flat.flatNo.localeCompare(b.flat.flatNo, undefined, { numeric: true }));
}

/** Closing opening-lines for the next FY (balance-sheet ledgers carried; surplus folded into the fund). */
export function carryForwardLines(master: Master, lines: Line[]): { ledgerId: string; flatNo?: string; debit: number; credit: number }[] {
  const types = new Map(master.ledgers.map(l => [l.id, l.type]));
  const net = new Map<string, number>();
  let nominal = 0;
  for (const l of lines) {
    const t = types.get(l.ledgerId);
    if (t === 'income' || t === 'expense') { nominal += l.dr - l.cr; continue; }
    const k = l.ledgerId + '|' + (l.ledgerId === SYS.RECV ? l.flatNo ?? '' : '');
    net.set(k, (net.get(k) ?? 0) + l.dr - l.cr);
  }
  if (nominal) net.set(SYS.FUND + '|', (net.get(SYS.FUND + '|') ?? 0) + nominal);
  const out: { ledgerId: string; flatNo?: string; debit: number; credit: number }[] = [];
  for (const [k, n] of net) {
    if (n === 0) continue;
    const [ledgerId, flatNo] = k.split('|');
    out.push({ ledgerId, flatNo: flatNo || undefined, debit: n > 0 ? n : 0, credit: n < 0 ? -n : 0 });
  }
  return out;
}
