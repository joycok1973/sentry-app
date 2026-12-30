import { FyData, Flat, Ledger, Line, Master } from './models';

export const SYS = { BANK: 'BANK', CASH: 'CASH', RECV: 'MAINT_RECV', INC: 'MAINT_INC', SUSP: 'SUSPENSE', FUND: 'FUND' };

/** Derives every double-entry journal line from the source records. Nothing here is stored. */
export function buildLines(master: Master, fy: FyData, fyFrom: string): Line[] {
  const out: Line[] = [];
  const bank = master.bankAccounts.find(b => !b.deleted)?.ledgerId ?? SYS.BANK;
  const live = <T extends { deleted?: boolean }>(a: T[]) => a.filter(x => !x.deleted);

  /** Two balanced lines for one event; each carries the other ledger as its contra. */
  const post = (date: string, ref: Line['ref'], refId: string, reference: string, narration: string,
    drLedger: string, drFlat: string | undefined, crLedger: string, crFlat: string | undefined, amount: number) => {
    out.push({ date, ledgerId: drLedger, flatNo: drFlat, dr: amount, cr: 0, ref, refId, reference, narration, contraId: crLedger });
    out.push({ date, ledgerId: crLedger, flatNo: crFlat, dr: 0, cr: amount, ref, refId, reference, narration, contraId: drLedger });
  };

  // opening balances (ledger-wise), with the difference parked in the General Fund
  let dr = 0, cr = 0;
  for (const o of live(fy.openingBalances)) {
    out.push({ date: fyFrom, ledgerId: o.ledgerId, flatNo: o.flatNo, dr: o.debit, cr: o.credit, ref: 'opening', refId: o.id, reference: '', narration: 'Opening balance' });
    dr += o.debit; cr += o.credit;
  }
  if (dr !== cr) {
    out.push({ date: fyFrom, ledgerId: SYS.FUND, dr: dr < cr ? cr - dr : 0, cr: dr > cr ? dr - cr : 0, ref: 'opening', refId: 'balancing', reference: '', narration: 'Opening balancing figure' });
  }

  // dated flat dues (arrears / advances brought forward): positive = owed by the flat, negative = paid in advance
  for (const d of live(fy.flatDues ?? [])) {
    if (d.amount > 0) post(d.date, 'flatdue', d.id, d.reference, d.narration, SYS.RECV, d.flatNo, SYS.FUND, undefined, d.amount);
    else if (d.amount < 0) post(d.date, 'flatdue', d.id, d.reference, d.narration, SYS.FUND, undefined, SYS.RECV, d.flatNo, -d.amount);
  }

  for (const t of live(fy.bankTxns)) {
    const l = t.status === 'tagged' && t.ledgerId ? t.ledgerId : SYS.SUSP;
    const flatNo = t.status === 'tagged' ? t.flatNo : undefined;
    const ref = t.reference ?? t.narration, nar = t.narration || ref;
    const total = t.credit || t.debit;
    const parts = t.status === 'tagged' && t.splits?.length && t.splits.reduce((s, x) => s + x.amount, 0) === total
      ? t.splits.map(x => ({ flatNo: x.flatNo as string | undefined, amount: x.amount, nar: `${nar} (flat ${x.flatNo}: ${(x.amount / 100).toFixed(2)} of ${(total / 100).toFixed(2)})` }))
      : [{ flatNo, amount: total, nar }];
    for (const p of parts) {
      if (t.credit) post(t.date, 'bank', t.id, ref, p.nar, bank, undefined, l, p.flatNo, p.amount);
      if (t.debit) post(t.date, 'bank', t.id, ref, p.nar, l, p.flatNo, bank, undefined, p.amount);
    }
  }
  for (const m of live(fy.manualTxns)) {
    const pay = m.mode === 'cash' ? SYS.CASH : bank;
    if (m.type === 'income') post(m.date, 'manual', m.id, '', m.narration, pay, undefined, m.ledgerId, m.flatNo, m.amount);
    else post(m.date, 'manual', m.id, '', m.narration, m.ledgerId, m.flatNo, pay, undefined, m.amount);
  }
  for (const d of live(fy.demands)) {
    post(d.month + '-01', 'demand', d.id, '', 'Maintenance ' + d.month, SYS.RECV, d.flatNo, SYS.INC, undefined, d.amount);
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
  const order = ['income', 'expense', 'asset', 'liability', 'fund'];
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

export interface FlatOutstanding { flat: Flat; opening: number; demanded: number; received: number; outstanding: number; monthsDue: number; advanceIn: number; }

export function flatOutstanding(master: Master, lines: Line[], to: string): FlatOutstanding[] {
  const out: FlatOutstanding[] = [];
  for (const flat of master.flats.filter(f => !f.deleted && f.active)) {
    let opening = 0, demanded = 0, received = 0, advanceIn = 0;
    for (const l of lines) {
      if (l.ledgerId !== SYS.RECV || l.flatNo !== flat.flatNo || l.date > to) continue;
      if (l.ref === 'opening' || l.ref === 'flatdue') { opening += l.dr - l.cr; advanceIn += Math.max(0, l.cr - l.dr); }
      else if (l.ref === 'demand') demanded += l.dr - l.cr;
      else received += l.cr - l.dr;
    }
    const outstanding = opening + demanded - received;
    out.push({ flat, opening, demanded, received, outstanding, monthsDue: flat.monthlyMaintenance ? outstanding / flat.monthlyMaintenance : 0, advanceIn });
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
