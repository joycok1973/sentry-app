/** Shows a screen's CSV rows (first row the headings) as a chat message, to share. */
import { money } from './utils';

export type Rows = (string | number)[][];
const MONEY = /^-?\d+\.\d{2}$/;
const MAX_TEXT = 6000;      // a longer link does not open

function prepare(rows: Rows) {
  const [head, ...body] = rows.map(r => r.map(v => String(v ?? '')));
  const used = head.map((_, i) => i).filter(i => body.some(r => r[i]));   // a column with nothing in it is left out
  const keep = used.length ? used : head.map((_, i) => i);
  const right = keep.map(i => body.some(r => r[i]) && body.every(r => !r[i] || MONEY.test(r[i]) || r[i] === 'Total'));
  const show = (v: string) => (MONEY.test(v) ? money(Math.round(Number(v) * 100)) : v.replace(/\s+/g, ' '));
  const total = body.length && body[body.length - 1].some(v => v === 'Total' || v === 'Totals') ? body.pop() : undefined;
  return { head: keep.map(i => head[i]), right, body: body.map(r => keep.map(i => show(r[i] ?? ''))), total: total && keep.map(i => show(total[i] ?? '')) };
}

export function csvText(title: string, subtitle: string, rows: Rows): string {
  const t = prepare(rows);
  const line = (r: string[]) => r.filter(Boolean).join(' | ');
  const out = [`*${title}*`, subtitle, '', `*${line(t.head)}*`];
  const end = t.total ? ['', `*${line(t.total)}*`] : [];
  let size = encodeURIComponent([...out, ...end].join('\n')).length;
  for (let i = 0; i < t.body.length; i++) {
    const next = line(t.body[i]);
    size += encodeURIComponent('\n' + next).length;
    if (size > MAX_TEXT) { out.push(`… ${t.body.length - i} more lines`); break; }
    out.push(next);
  }
  return [...out, ...end].join('\n');
}
