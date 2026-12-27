import fs from 'fs';
import * as pdfjs from '../node_modules/pdfjs-dist/legacy/build/pdf.mjs';
import { parseStatement } from '../src/app/core/statement-parser.ts';
const data = new Uint8Array(fs.readFileSync(process.argv[2] ?? '../docs/2026-04-APR.pdf'));
const doc = await pdfjs.getDocument({ data, verbosity: 0 }).promise;
const items: any[] = [];
for (let p = 1; p <= doc.numPages; p++) {
  const c = await (await doc.getPage(p)).getTextContent();
  for (const it of c.items as any[]) items.push({ str: it.str, x: it.transform[4], y: it.transform[5], w: it.width, page: p });
}
const r = parseStatement(items);
console.log('rows', r.txns.length, 'open', r.openingBalance! / 100, 'close', r.closingBalance! / 100, 'period', r.periodFrom, r.periodTo);
console.log('footer', r.footerDebit! / 100, r.footerCredit! / 100, 'warnings', r.warnings);
for (const t of r.txns) console.log(t.date, t.chqNo.padEnd(6), t.cod.padEnd(3), String(t.debit / 100).padStart(9), String(t.credit / 100).padStart(9), t.narration.slice(0, 60), t.warning ?? '');
