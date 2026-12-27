/** Pure statement parser. Works on positioned text items so it can run in the browser (pdf.js) and in node tests. */
export interface TextItem { str: string; x: number; y: number; w: number; page: number; }

export interface ParsedTxn {
  date: string;          // YYYY-MM-DD
  chqNo: string;
  narration: string;
  cod: string;
  debit: number;         // paise
  credit: number;        // paise
  balance: number;       // paise
  warning?: string;
}

export interface ParsedStatement {
  periodFrom?: string;
  periodTo?: string;
  accountNo?: string;
  openingBalance?: number;
  closingBalance?: number;
  footerDebit?: number;
  footerCredit?: number;
  txns: ParsedTxn[];
  warnings: string[];
}

const MONTHS: Record<string, string> = {
  JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06',
  JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12',
};
const DATE_RE = /^(\d{2})-([A-Z]{3})-(\d{4})$/;
const AMT_RE = /^\d+\.\d{2}$/;
const FOOTER_RE = /Total Debit|denotes cancelled|computer generated/i;

// Column boundaries (pdf points) observed in the IOB statement layout.
const COL = { dateMax: 90, chqMin: 105, narrMin: 155, codMin: 295, amtMin: 330, balMin: 495, creditRight: 430 };

const toPaise = (s: string) => Math.round(parseFloat(s) * 100);

export function parseStatement(items: TextItem[]): ParsedStatement {
  const warnings: string[] = [];
  const out: ParsedStatement = { txns: [], warnings };
  const all = items.filter(i => i.str.trim() !== '');

  const full = all.map(i => i.str).join(' ');
  const per = /period from (\d{2})\/(\d{2})\/(\d{4}) to (\d{2})\/(\d{2})\/(\d{4})/.exec(full);
  if (per) { out.periodFrom = `${per[3]}-${per[2]}-${per[1]}`; out.periodTo = `${per[6]}-${per[5]}-${per[4]}`; }
  const acc = /Account Number\s*-\s*(\d+)/.exec(full);
  if (acc) out.accountNo = acc[1];
  const td = /Total Debit:\s*([\d.]+)\s*Total Credit:\s*([\d.]+)/.exec(full);
  if (td) { out.footerDebit = toPaise(td[1]); out.footerCredit = toPaise(td[2]); }

  const pages = [...new Set(all.map(i => i.page))].sort((a, b) => a - b);
  let prevBalance: number | undefined;

  for (const pg of pages) {
    const pItems = all.filter(i => i.page === pg);
    // drop footer lines (grouped by y)
    const footerYs = new Set<number>();
    for (const it of pItems) if (FOOTER_RE.test(it.str)) footerYs.add(Math.round(it.y));
    const body = pItems.filter(i => !footerYs.has(Math.round(i.y)));

    const starts = body.filter(i => i.x < COL.dateMax && DATE_RE.test(i.str.trim()))
      .sort((a, b) => b.y - a.y);

    starts.forEach((st, idx) => {
      const top = st.y + 2;
      const bottom = idx + 1 < starts.length ? starts[idx + 1].y + 2 : -Infinity;
      const rowItems = body.filter(i => i.y <= top && i.y > bottom);
      const m = DATE_RE.exec(st.str.trim())!;
      const date = `${m[3]}-${MONTHS[m[2]] ?? '00'}-${m[1]}`;

      let chqNo = '', cod = '', debit = 0, credit = 0, balance = NaN;
      const lines = new Map<number, TextItem[]>();
      for (const it of rowItems) {
        const s = it.str.trim();
        if (!s || it === st) continue;
        if (it.x >= COL.balMin && AMT_RE.test(s)) { balance = toPaise(s); continue; }
        if (it.x >= COL.amtMin && AMT_RE.test(s)) {
          if (it.x + it.w < COL.creditRight) debit = toPaise(s); else credit = toPaise(s);
          continue;
        }
        if (it.x >= COL.codMin && it.x < COL.amtMin) { cod = s; continue; }
        if (it.x >= COL.chqMin && it.x < COL.narrMin && /^\d+$/.test(s)) { chqNo = s; continue; }
        if (it.x >= COL.narrMin && it.x < COL.codMin) {
          const k = Math.round(it.y);
          (lines.get(k) ?? lines.set(k, []).get(k)!).push(it);
        }
      }
      const narration = [...lines.entries()].sort((a, b) => b[0] - a[0])
        .map(([, arr]) => arr.sort((a, b) => a.x - b.x).map(i => i.str.trim()).join(' ').replace(/\s+/g, ' '))
        .reduce((acc, l) => (acc === '' ? l : /[-\/]$/.test(acc) ? acc + l : acc + ' ' + l), '');

      const t: ParsedTxn = { date, chqNo, narration, cod, debit, credit, balance };
      if (Number.isNaN(balance)) t.warning = 'Balance not found';
      else if (prevBalance !== undefined) {
        const delta = balance - prevBalance;
        const expected = credit - debit;
        if (delta !== expected) {
          // column position disagreed with balance chain: trust the balance for direction
          if (Math.abs(delta) === (debit || credit)) {
            const amt = Math.abs(delta);
            t.debit = delta < 0 ? amt : 0; t.credit = delta > 0 ? amt : 0;
            t.warning = 'Direction corrected from running balance';
          } else t.warning = 'Balance does not follow previous row (a row may be missing)';
        }
      }
      if (!Number.isNaN(balance)) prevBalance = balance;
      out.txns.push(t);
    });
  }

  if (out.txns.length) {
    const f = out.txns[0];
    out.openingBalance = f.balance - f.credit + f.debit;
    out.closingBalance = out.txns[out.txns.length - 1].balance;
    const sd = out.txns.reduce((s, t) => s + t.debit, 0);
    const sc = out.txns.reduce((s, t) => s + t.credit, 0);
    if (out.footerDebit !== undefined && sd !== out.footerDebit) warnings.push(`Debit total ${sd / 100} differs from statement footer ${out.footerDebit / 100}`);
    if (out.footerCredit !== undefined && sc !== out.footerCredit) warnings.push(`Credit total ${sc / 100} differs from statement footer ${out.footerCredit / 100}`);
  } else warnings.push('No transactions found in this PDF');
  return out;
}
