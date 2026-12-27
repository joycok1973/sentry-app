import fs from 'fs';
import * as pdfjs from '../node_modules/pdfjs-dist/legacy/build/pdf.mjs';
import { parseStatement } from '../src/app/core/statement-parser';
import { newMaster, newFy } from '../src/app/core/seed';
import { suggest, payerKeys } from '../src/app/core/tagging';
import { buildStatement, markPending, pendingBreakdown } from '../src/app/core/statement';
import { buildLines, trialBalance, balanceSheet, incomeExpenditure, flatOutstanding } from '../src/app/core/ledger-engine';
import { txnFingerprint } from '../src/app/core/utils';
import { BankTxn } from '../src/app/core/models';

const assert = (c: boolean, m: string) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const doc = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync('../docs/2026-04-APR.pdf')), verbosity: 0 }).promise;
const items: any[] = [];
for (let p = 1; p <= doc.numPages; p++) for (const it of (await (await doc.getPage(p)).getTextContent()).items as any[]) items.push({ str: it.str, x: it.transform[4], y: it.transform[5], w: it.width, page: p });
const st = parseStatement(items);

// dedupe
const fps = st.txns.map(txnFingerprint);
assert(new Set(fps).size === st.txns.length, `all ${st.txns.length} fingerprints unique (identical same-day cash rows kept apart)`);
const first = st.txns.slice(0, 30), second = st.txns.slice(20);   // overlapping statements
const seen = new Set(first.map(txnFingerprint));
assert(second.filter(t => !seen.has(txnFingerprint(t))).length === 29, 'overlapping upload adds only the 29 new rows');

// master with a few flats
const master = newMaster('IOB', '224302000000016', 'IOBA0002243');
for (const f of ['5A', '6', '11A', '11B']) master.flats.push({ id: 'flat-' + f, flatNo: f, ownerName: 'Owner ' + f, monthlyMaintenance: 375000, active: true, rev: 1, updatedAt: '', updatedBy: '' });
const fy = newFy('2026-27');
fy.openingBalances.push({ id: 'ob-BANK-', ledgerId: 'BANK', debit: st.openingBalance!, credit: 0, rev: 1, updatedAt: '', updatedBy: '' });
fy.bankTxns = st.txns.map((t, i): BankTxn => ({ id: 't' + i, fp: txnFingerprint(t), importId: 'i', date: t.date, chqNo: t.chqNo, reference: t.narration, narration: t.narration, cod: t.cod, debit: t.debit, credit: t.credit, balance: t.balance, status: 'untagged', rev: 1, updatedAt: '', updatedBy: '' }));

let sugg = 0, flatHits = 0; const unsug: string[] = [];
for (const t of fy.bankTxns) { const s = suggest(t, master, []); if (s) { sugg++; if (s.flatNo) flatHits++; } else unsug.push(t.narration.slice(0, 40)); }
console.log(`suggestions ${sugg}/${fy.bankTxns.length}, with flat ${flatHits}; none for:`, unsug.length);
const sFlat = suggest(fy.bankTxns[0], master, []);
assert(sFlat?.ledgerId === 'MAINT_RECV' && sFlat?.flatNo === '5A', `5A in narration -> flat 5A (got ${JSON.stringify(sFlat)})`);
assert(suggest(fy.bankTxns[7], master, [])?.ledgerId === 'BANK_CH', 'bank charges rule');
assert(payerKeys(fy.bankTxns[1])[0] === 'CR|UPI:P G PRAGEESH', 'payer key ' + payerKeys(fy.bankTxns[1])[0]);

// before tagging: everything in suspense, still tallies
let lines = buildLines(master, fy, '2026-04-01');
let tb = trialBalance(master, lines, '2027-03-31');
assert(tb.totalDr === tb.totalCr, 'TB tallies (untagged -> suspense)');
const bank = tb.rows.find(r => r.ledger.id === 'BANK')!;
assert(bank.dr === st.closingBalance, `bank closing equals statement closing ${st.closingBalance! / 100}`);

// accept all suggestions that have them; tag the rest as misc
for (const t of fy.bankTxns) { const s = suggest(t, master, []); t.status = 'tagged'; t.ledgerId = s?.ledgerId ?? (t.credit ? 'OTHER_INC' : 'GENERAL'); t.flatNo = s?.flatNo; if (t.ledgerId === 'MAINT_RECV' && !t.flatNo) t.flatNo = '6'; }
fy.demands.push(...['5A', '6', '11A', '11B'].map(f => ({ id: 'd-' + f, flatNo: f, month: '2026-04', amount: 375000, rev: 1, updatedAt: '', updatedBy: '' })));
lines = buildLines(master, fy, '2026-04-01');
tb = trialBalance(master, lines, '2027-03-31');
assert(tb.totalDr === tb.totalCr, 'TB tallies after tagging + demand');
const bs = balanceSheet(master, lines, '2026-04-01', '2026-04-30');
assert(bs.totalAssets === bs.totalLiabilities, `balance sheet balances (${bs.totalAssets / 100})`);
const pl = incomeExpenditure(master, lines, '2026-04-01', '2026-04-30');
console.log('income', pl.totalIncome / 100, 'expense', pl.totalExpense / 100, 'surplus', pl.surplus / 100);
const fo = flatOutstanding(master, lines, '2026-04-30');
console.log('flat outstanding', fo.map(f => `${f.flat.flatNo}:${f.outstanding / 100}`).join(' '));

// dated flat dues + statements
fy.flatDues.push({ id: 'fd1', flatNo: '5A', date: '2026-03-15', reference: 'BILL-77', narration: 'Arrears Jan-Mar 2026', amount: 1125000, rev: 1, updatedAt: '', updatedBy: '' });
fy.flatDues.push({ id: 'fd2', flatNo: '11A', date: '2026-04-01', reference: 'ADV-1', narration: 'Advance paid', amount: -750000, rev: 1, updatedAt: '', updatedBy: '' });
lines = buildLines(master, fy, '2026-04-01');
tb = trialBalance(master, lines, '2027-03-31');
assert(tb.totalDr === tb.totalCr, 'TB tallies with dated flat dues');
const st5 = buildStatement(lines, 'MAINT_RECV', '2026-04-01', '2027-03-31', '5A');
assert(st5.opening === 1125000, 'flat 5A statement brings forward arrears dated before the FY (' + st5.opening / 100 + ')');
const fo2 = flatOutstanding(master, lines, '2027-03-31');
assert(st5.closing === fo2.find(f => f.flat.flatNo === '5A')!.outstanding, 'flat statement closing equals flat outstanding report');
const st11 = buildStatement(lines, 'MAINT_RECV', '2026-04-01', '2027-03-31', '11A');
assert(st11.rows.some(r => r.reference === 'ADV-1' && r.cr === 750000), '11A advance appears as a credit row with its reference');
const stBank = buildStatement(lines, 'BANK', '2026-04-01', '2027-03-31');
assert(stBank.closing === st.closingBalance, 'bank ledger statement closing equals bank statement closing');
assert(stBank.rows.find(r => r.ref === 'bank')!.reference.startsWith('NEFT-ICIC'), 'bank ledger rows carry the bank reference');
const stMonth = buildStatement(lines, 'BANK', '2026-04-10', '2026-04-30');
assert(stMonth.opening + stMonth.totalDr - stMonth.totalCr === stMonth.closing, 'period statement b/f + movement = closing');

// pending split: two unpaid months show as two records, oldest paid first
{
  const f: any = { schema: 1, fy: '2026-27', openingBalances: [], imports: [], bankTxns: [], manualTxns: [], demands: [], flatDues: [] };
  for (const mo of ['2026-04', '2026-05', '2026-06']) f.demands.push({ id: 'd-9Z-' + mo, flatNo: '9Z', month: mo, amount: 375000, rev: 1, updatedAt: '', updatedBy: '' });
  f.manualTxns.push({ id: 'm1', date: '2026-04-06', narration: 'part', amount: 200000, type: 'income', ledgerId: 'MAINT_RECV', flatNo: '9Z', mode: 'bank', rev: 1, updatedAt: '', updatedBy: '' });
  const pl = buildLines(master, f, '2026-04-01');
  const pb = pendingBreakdown(pl, '9Z', '2027-03-31');
  assert(pb.items.length === 3 && pb.items[0].pending === 175000 && pb.items[1].pending === 375000, 'part payment clears oldest month first: Apr 1750 + May 3750 + Jun 3750 pending');
  assert(pb.items.reduce((a, i) => a + i.pending, 0) === 925000, 'pending records add up to the flat outstanding');
}

{
  const f: any = { schema: 1, fy: '2026-27', openingBalances: [], imports: [], bankTxns: [], manualTxns: [], demands: [], flatDues: [] };
  f.flatDues.push({ id: 'x1', flatNo: '8Q', date: '2026-01-01', reference: 'JAN', narration: 'Jan', amount: 375000, rev: 1, updatedAt: '', updatedBy: '' });
  for (const mo of ['2026-04', '2026-05']) f.demands.push({ id: 'd-8Q-' + mo, flatNo: '8Q', month: mo, amount: 375000, rev: 1, updatedAt: '', updatedBy: '' });
  f.manualTxns.push({ id: 'm2', date: '2026-04-06', narration: 'pay', amount: 500000, type: 'income', ledgerId: 'MAINT_RECV', flatNo: '8Q', mode: 'bank', rev: 1, updatedAt: '', updatedBy: '' });
  const l8 = buildLines(master, f, '2026-04-01');
  const one = markPending(buildStatement(l8, 'MAINT_RECV', '0000-01-01', '2027-03-31', '8Q'), l8, '8Q', '2027-03-31');
  const bills = one.rows.filter(r => r.dr > 0);
  assert(one.opening === 0 && bills.length === 3 && bills[0].pending === 0 && bills[1].pending === 250000 && bills[2].pending === 375000, 'single flat statement flags Jan paid, Apr part paid, May pending');
}

{
  const f: any = { schema: 1, fy: '2026-27', openingBalances: [], imports: [], manualTxns: [], demands: [], flatDues: [],
    bankTxns: [{ id: 'b1', fp: 'x', importId: 'i', date: '2026-05-02', chqNo: '', reference: 'UPI-OWNER', narration: 'Owner two flats', cod: '', debit: 0, credit: 750000, balance: 750000,
      ledgerId: 'MAINT_RECV', status: 'tagged', splits: [{ flatNo: '3A', amount: 375000 }, { flatNo: '3B', amount: 375000 }], rev: 1, updatedAt: '', updatedBy: '' }] };
  for (const fl of ['3A', '3B']) f.demands.push({ id: 'd-' + fl, flatNo: fl, month: '2026-05', amount: 375000, rev: 1, updatedAt: '', updatedBy: '' });
  const ls = buildLines(master, f, '2026-04-01');
  const a = buildStatement(ls, 'MAINT_RECV', '2026-04-01', '2027-03-31', '3A'), b = buildStatement(ls, 'MAINT_RECV', '2026-04-01', '2027-03-31', '3B');
  assert(a.closing === 0 && b.closing === 0, 'one payment split across two flats clears both flats');
  assert(trialBalance(master, ls, '2027-03-31').totalDr === trialBalance(master, ls, '2027-03-31').totalCr, 'TB tallies with a split payment');
  assert(buildStatement(ls, 'BANK', '2026-04-01', '2027-03-31').rows.filter(r => r.ref === 'bank').length === 2 && buildStatement(ls, 'BANK', '2026-04-01', '2027-03-31').closing === 750000, 'bank ledger still receives the full amount');
}

{
  const base: any = { id: 'c1', fp: 'c', importId: 'i', date: '2026-05-03', chqNo: '', cod: '', debit: 0, balance: 0, status: 'untagged', rev: 1, updatedAt: '', updatedBy: '' };
  const cash = (ref: string, credit: number) => suggest({ ...base, reference: ref, narration: ref, credit } as any, master, []);
  const a = cash('BY CASH SASIDHARAN', 375000), b = cash('BY CASH', 375000), c = cash('BY CASH SASIDHARAN', 500000), d = cash('BY CASH SASIDHARAN', 750000);
  assert(a?.ledgerId === 'MAINT_RECV' && a.confidence >= 0.9 && !a.flatNo && a.noFlatOk === true, 'BY CASH SASIDHARAN 3750 -> MMC Receivable, no flat');
  assert(b?.ledgerId === 'MAINT_RECV', 'BY CASH 3750 -> MMC Receivable');
  assert(c === undefined && d === undefined, 'other cash deposit amounts are left for you to tag');
}
