import fs from 'fs';
import * as pdfjs from '../node_modules/pdfjs-dist/legacy/build/pdf.mjs';
import { parseStatement } from '../src/app/core/statement-parser';
import { newMaster, newFy } from '../src/app/core/seed';
import { suggest, payerKeys } from '../src/app/core/tagging';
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
fy.bankTxns = st.txns.map((t, i): BankTxn => ({ id: 't' + i, fp: txnFingerprint(t), importId: 'i', date: t.date, chqNo: t.chqNo, narration: t.narration, cod: t.cod, debit: t.debit, credit: t.credit, balance: t.balance, status: 'untagged', rev: 1, updatedAt: '', updatedBy: '' }));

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
