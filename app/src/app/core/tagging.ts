import { BankTxn, Master } from './models';

export interface Suggestion { ledgerId: string; flatNo?: string; confidence: number; reason: string; noFlatOk?: boolean; }

const clean = (s: string) => s.toUpperCase().replace(/\s+/g, ' ').trim();

/** Payer keys from specific to generic. Prefixed with direction so a refund is not confused with a payment. */
/** The bank's own text. Older records only have `narration`. */
const refOf = (t: { reference?: string; narration: string }) => t.reference ?? t.narration;
/** Bank text plus anything the user typed on top of it, for keyword and flat matching. */
const textOf = (t: { reference?: string; narration: string }) => (t.narration && t.narration !== refOf(t) ? `${refOf(t)} ${t.narration}` : refOf(t));

export function payerKeys(t: Pick<BankTxn, 'reference' | 'narration' | 'credit' | 'debit'>): string[] {
  const dir = t.credit ? 'CR' : 'DR';
  const n = clean(refOf(t));
  const keys: string[] = [];
  let m: RegExpExecArray | null;
  if (n.startsWith('UPI/')) {
    const p = n.split('/').map(x => x.trim());
    const i = p.indexOf('CR');
    const name = i >= 0 ? p[i + 1] : p[2];
    if (name) keys.push(`UPI:${name}`);
  } else if (n.startsWith('IMPS/')) {
    const p = n.split('/').map(x => x.trim());
    const name = p[2], acct = (p[4] ?? '').replace(/\D/g, '').slice(-4);
    if (name && acct) keys.push(`IMPS:${name}:${acct}`);
    if (name) keys.push(`IMPS:${name}`);
  } else if ((m = /^(NEFT|RTGS)-[A-Z]+-[A-Z0-9]+-([^-\/]+)/.exec(n))) {
    keys.push(`${m[1]}:${m[2].trim()}`);
  } else if (/^BY CASH/.test(n)) {
    // a cash deposit says who paid it in, not what it is for: never learn or match on it
  } else if (/^TO CASH/.test(n)) {
    keys.push(n.replace(/\d+/g, '').trim());
    keys.push(n.slice(0, 7));
  } else if (n.startsWith('CHARGES FOR')) {
    keys.push('CHARGES FOR PORD');
  } else {
    const k = n.replace(/\b\d+\b/g, '').replace(/\s+/g, ' ').trim();
    if (k) keys.push(k);
  }
  return keys.map(k => `${dir}|${k}`);
}

/** Looks for a valid flat number mentioned in the narration. */
export function flatFromNarration(narration: string, flats: string[]): string | undefined {
  const set = new Map(flats.map(f => [f.replace(/\s+/g, '').toUpperCase(), f]));
  const n = narration.toUpperCase();
  const cands: string[] = [];
  for (const m of n.matchAll(/FLAT\s*(\d{1,3}\s*[A-Z]?)/g)) cands.push(m[1]);
  for (const m of n.matchAll(/(?:^|[^A-Z0-9])(\d{1,3})\s?([A-Z])(?![A-Z0-9])/g)) cands.push(m[1] + m[2]);
  for (const c of cands) {
    const k = c.replace(/\s+/g, '');
    if (set.has(k)) return set.get(k);
  }
  return undefined;
}

const tokens = (s: string) => new Set(clean(s).replace(/[^A-Z ]/g, ' ').split(' ').filter(w => w.length > 2));
function jaccard(a: Set<string>, b: Set<string>) {
  if (!a.size || !b.size) return 0;
  let i = 0; for (const x of a) if (b.has(x)) i++;
  return i / (a.size + b.size - i);
}

export function suggest(t: BankTxn, master: Master, history: BankTxn[]): Suggestion | undefined {
  const flatList = master.flats.filter(f => !f.deleted).map(f => f.flatNo);
  const flatIn = flatFromNarration(textOf(t), flatList);
  const isFlatLedger = (id: string) => !!master.ledgers.find(l => l.id === id)?.isFlatLedger;
  const dir = t.credit ? 'cr' : 'dr';

  // cash deposits ("BY CASH <name>") can be any kind of income: no guessing, only a flat number written in the text
  if (/^BY CASH/.test(clean(refOf(t)))) {
    // exactly one month's maintenance: MMC Receivable; the flat is added afterwards if the text does not name it
    const oneMonth = t.credit > 0 && (t.credit === 375000 || master.flats.some(f => !f.deleted && f.monthlyMaintenance === t.credit));
    if (oneMonth) return { ledgerId: 'MAINT_RECV', flatNo: flatIn, confidence: 0.9, reason: flatIn ? `Cash deposit of one month's maintenance, flat ${flatIn} in narration` : "Cash deposit of one month's maintenance", noFlatOk: true };
    return flatIn && t.credit ? { ledgerId: 'MAINT_RECV', flatNo: flatIn, confidence: 0.8, reason: `Flat ${flatIn} in narration` } : undefined;
  }

  // 1. a payer confirmed before
  for (const key of payerKeys(t)) {
    const p = master.payerMap.find(x => !x.deleted && x.payerKey === key);
    if (p) {
      const flatNo = isFlatLedger(p.ledgerId) ? (flatIn ?? p.flatNo) : undefined;
      return { ledgerId: p.ledgerId, flatNo, confidence: key === payerKeys(t)[0] ? 0.95 : 0.85, reason: 'Same payer tagged earlier' };
    }
  }
  // 2. keyword rules
  const rules = master.rules.filter(r => !r.deleted && (r.direction === 'any' || r.direction === dir)).sort((a, b) => a.priority - b.priority);
  for (const r of rules) {
    let hit = false;
    try { hit = new RegExp(r.pattern, 'i').test(textOf(t)); } catch { /* bad regex */ }
    if (hit) {
      const flatNo = isFlatLedger(r.ledgerId) ? (flatIn ?? r.flatNo) : undefined;
      return { ledgerId: r.ledgerId, flatNo, confidence: flatNo || !isFlatLedger(r.ledgerId) ? 0.8 : 0.6, reason: 'Keyword rule' };
    }
  }
  // 3. flat number found in narration on a receipt
  if (flatIn && t.credit) return { ledgerId: 'MAINT_RECV', flatNo: flatIn, confidence: 0.8, reason: `Flat ${flatIn} in narration` };
  // 4. similar earlier narration
  const mine = tokens(refOf(t));
  let best: BankTxn | undefined, bs = 0;
  for (const h of history) {
    if (h.status !== 'tagged' || !h.ledgerId || (!!h.credit !== !!t.credit)) continue;
    const s = jaccard(mine, tokens(refOf(h)));
    if (s > bs) { bs = s; best = h; }
  }
  if (best && bs >= 0.5) return { ledgerId: best.ledgerId!, flatNo: best.flatNo, confidence: 0.55, reason: 'Similar to an earlier entry' };
  // 5. amount equals a flat's maintenance
  if (t.credit) {
    const amts = master.flats.filter(f => !f.deleted && f.monthlyMaintenance).map(f => f.monthlyMaintenance);
    if (amts.some(a => t.credit % a === 0)) return { ledgerId: 'MAINT_RECV', confidence: 0.4, reason: 'Amount matches maintenance' };
  }
  return undefined;
}

/** The person named in a bank reference (UPI, IMPS, NEFT, RTGS or a cash line), or '' when there is none. */
export function payerName(t: Pick<BankTxn, 'reference' | 'narration' | 'credit' | 'debit'>): string {
  const m = /^(?:CR|DR)\|(?:UPI|IMPS|NEFT|RTGS):(.+?)(?::\d{4})?$/.exec(payerKeys(t)[0] ?? '');
  if (m) return m[1];
  const cash = /^(?:BY|TO) CASH\b(.*)$/.exec(clean(refOf(t)));
  return cash ? cash[1].replace(/[^A-Z .]+/g, ' ').replace(/\s+/g, ' ').trim() : '';
}

/** Short readable title for a bank line: the payer's name for UPI/IMPS/NEFT, otherwise the narration. */
export function payerLabel(t: Pick<BankTxn, 'reference' | 'narration' | 'credit' | 'debit'>): string {
  const m = /^(?:CR|DR)\|(UPI|IMPS|NEFT|RTGS):(.+?)(?::\d{4})?$/.exec(payerKeys(t)[0] ?? '');
  return m ? `${m[2]} · ${m[1]}` : refOf(t);
}
