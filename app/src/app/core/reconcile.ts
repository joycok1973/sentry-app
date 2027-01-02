import { Line } from './models';
import { Statement } from './statement';

/** Part of a payment set against a bill of the same flat. */
export interface BillMatch { flatNo: string; payKey: string; billKey: string; amount: number; }
/** A bill, or a payment, with how much of it is matched. */
export interface Item { key: string; date: string; narration: string; amount: number; matched: number; }

export interface Reconciliation {
  flatNo: string;
  bills: Item[]; payments: Item[];
  matches: BillMatch[];
  due: number;        // the account balance: what is billed less what is paid
  broken: boolean;    // an entry was changed or removed after it was matched
  complete: boolean;  // nothing is left over while a bill is unpaid: only then is a status shown
}

const keyOf = (l: { ref: string; refId: string }) => `${l.ref}|${l.refId}`;

/** One flat's maintenance account, its bills and payments, with the matches laid over them. */
export function reconcile(lines: Line[], flatNo: string, to: string, all: BillMatch[]): Reconciliation {
  const bills = new Map<string, Item>(), payments = new Map<string, Item>();
  let due = 0;
  for (const l of lines) {
    if (l.ledgerId !== 'MAINT_RECV' || l.flatNo !== flatNo || l.date > to) continue;
    due += l.dr - l.cr;
    const [list, amount] = l.dr > 0 ? [bills, l.dr] : [payments, l.cr];
    if (amount <= 0) continue;
    const item = list.get(keyOf(l)) ?? { key: keyOf(l), date: l.date, narration: l.narration, amount: 0, matched: 0 };
    item.amount += amount;
    list.set(item.key, item);
  }
  let broken = false;
  const matches: BillMatch[] = [];
  for (const m of all) {
    if (m.flatNo !== flatNo) continue;
    const bill = bills.get(m.billKey), pay = payments.get(m.payKey);
    if (!bill || !pay || bill.matched + m.amount > bill.amount || pay.matched + m.amount > pay.amount) { broken = true; continue; }
    bill.matched += m.amount; pay.matched += m.amount;
    matches.push(m);
  }
  const byDate = (x: Map<string, Item>) => [...x.values()].sort((a, b) => a.date.localeCompare(b.date));
  const result = { flatNo, bills: byDate(bills), payments: byDate(payments), matches, due, broken, complete: false };
  result.complete = !broken && !(result.payments.some(p => p.matched < p.amount) && result.bills.some(b => b.matched < b.amount));
  return result;
}

/** The matches kept, and what is left of the payments set against the oldest unpaid bills. */
export function autoMatch(r: Reconciliation): BillMatch[] {
  const out = [...r.matches];
  const bills = r.bills.map(b => ({ key: b.key, left: b.amount - b.matched }));
  for (const p of r.payments) {
    let left = p.amount - p.matched;
    for (const b of bills) {
      const amount = Math.min(left, b.left);
      if (amount <= 0) continue;
      out.push({ flatNo: r.flatNo, payKey: p.key, billKey: b.key, amount });
      left -= amount; b.left -= amount;
    }
  }
  return out;
}

/** Puts Paid, Part paid or Pending on the bills of a statement, for the flats that are fully reconciled. */
export function applyStatus(st: Statement, lines: Line[], flats: string[], to: string, all: BillMatch[], money: (p: number) => string): Statement {
  const bills = new Map<string, Item>();
  for (const flat of flats) {
    const r = reconcile(lines, flat, to, all);
    if (r.complete) for (const b of r.bills) bills.set(flat + '|' + b.key, b);
  }
  return { ...st, rows: st.rows.map(row => {
    const b = row.dr > 0 ? bills.get(row.flatNo + '|' + keyOf(row)) : undefined;
    if (!b) return row;
    const status = b.matched >= b.amount ? 'paid' : b.matched > 0 ? 'part' : 'pending';
    return { ...row, mark: { status, note: status === 'part' ? `${money(b.amount - b.matched)} due` : '' } };
  }) };
}
