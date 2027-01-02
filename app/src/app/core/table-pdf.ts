/**
 * A screen's CSV rows (first row the headings) as a PDF on A4, for saving or printing. Each page is drawn by the
 * browser and stored as a picture, so the rupee sign and names in any language come out as they do on screen, with no
 * fonts to carry. The text in the file cannot be selected or searched.
 */
import { Rows } from './csv-table';
import { dispWhen, oneLine, plainHead, signed, signsOf } from './utils';

const DPI = 150, LONG = Math.round(11.69 * DPI), SHORT = Math.round(8.27 * DPI);
const MARGIN = 60, PAD = 8, MONEY = /^-?\d+\.\d{2}$/;
const FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";

interface Line { cells: string[][]; height: number; bold: boolean; title: boolean; gap: boolean; paid?: boolean; }

export async function tablePdf(title: string, heading: string, rows: Rows, period = ''): Promise<Blob> {
  const all = rows.map(r => r.map(v => oneLine(String(v ?? '').replace(/[ \t\r\n]+/g, ' ').trim())));
  const body = all.slice(1);
  const signs = (all[0] ?? []).map(signsOf), head = (all[0] ?? []).map(plainHead);
  // a column with nothing in it is left out
  const count = Math.max(head.length, ...body.map(r => r.length));
  const keep = Array.from({ length: count }, (_, i) => i).filter(i => !body.length || body.some(r => r[i]));
  const landscape = keep.length > 5, width = landscape ? LONG : SHORT, height = landscape ? SHORT : LONG;
  const size = keep.length > 8 ? 16 : 19, lead = Math.round(size * 1.35), room = width - 2 * MARGIN;
  const font = (bold: boolean) => `${bold ? '600 ' : ''}${size}px ${FONT}`;

  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const g = canvas.getContext('2d')!;

  const show = (v: string, i: number) => (MONEY.test(v) ? signed(Math.round(Number(v) * 100), signs[i]) : v);
  const table = [head, ...body.map(r => r.map(show))].map(r => keep.map(i => r[i] ?? ''));
  const isMoney = keep.map(i => body.filter(r => MONEY.test(r[i] ?? '')).length > body.filter(r => r[i] && !MONEY.test(r[i])).length);
  const single = (r: string[]) => r.filter(Boolean).length === 1 && !!r[0];   // a heading of a section within the table

  const isDate = keep.map(i => body.filter(r => /^\d{2}\u00a0[A-Z][a-z]{2}\u00a0\d{2}$/.test(r[i] ?? '')).length > body.filter(r => r[i]).length / 2);
  const stiff = keep.map((_, c) => isMoney[c] || isDate[c]);
  // each column as wide as its longest entry; when they do not all fit, text columns give way; amounts and dates do not
  // measured both ways, as some text is wider plain than bold; in whole pixels, so none is lost taking the padding off
  const measure = (v: string) => Math.ceil(Math.max(...[false, true].map(bold => { g.font = font(bold); return g.measureText(v).width; })));
  const want = keep.map((_, c) => Math.min(620, Math.max(40, ...table.filter(r => !single(r)).map(r => measure(r[c])))) + 2 * PAD);
  const fixed = want.reduce((s, w, c) => s + (stiff[c] ? w : 0), 0), loose = want.reduce((s, w, c) => s + (stiff[c] ? 0 : w), 0);
  const total = fixed + loose;
  let widths = want;
  if (total > room) widths = loose && room - fixed > room * 0.3 ? want.map((w, c) => stiff[c] ? w : w * (room - fixed) / loose) : want.map(w => w * room / total);
  else if (loose) widths = want.map((w, c) => stiff[c] ? w : w + (room - total) * w / loose);
  const tableWidth = widths.reduce((s, w) => s + w, 0);

  const wrap = (text: string, max: number): string[] => {
    const out: string[] = [];
    let line = '';
    for (const word of text.split(' ')) {
      const next = line ? `${line} ${word}` : word;
      if (g.measureText(next).width <= max) { line = next; continue; }
      if (line) out.push(line);
      line = word;
      while (line.length > 1 && g.measureText(line).width > max) {   // a word longer than its column is broken
        let n = line.length - 1;
        while (n > 1 && g.measureText(line.slice(0, n)).width > max) n--;
        out.push(line.slice(0, n)); line = line.slice(n);
      }
    }
    out.push(line);
    return out;
  };
  const lay = (r: string[], isHead: boolean): Line => {
    const gap = !r.some(Boolean), title = !isHead && single(r) && keep.length > 1;
    const bold = isHead || title || r.some(v => v === 'Total' || v === 'Totals');
    g.font = font(bold);
    const cells = gap ? [] : title ? [wrap(r[0], tableWidth - 2 * PAD)] : r.map((v, c) => wrap(v, widths[c] - 2 * PAD));
    return { cells, height: gap ? lead : Math.max(...cells.map(c => c.length)) * lead + PAD, bold, title, gap };
  };
  const top = lay(table[0], true);
  // in a dated statement, the rows where money came in (or a bill was settled) are shaded, to match them at a glance
  const credit = head.includes('Date') ? head.findIndex(h => h === 'Credit' || h === 'Paid' || h === 'Received') : -1;
  const lines = table.slice(1).map((r, i) => {
    const line = lay(r, false);
    line.paid = !line.bold && credit >= 0 && Number(body[i][credit]) > 0;
    return line;
  });

  // share the rows out over pages, each starting with the headings
  const start = MARGIN + (period ? 118 : 90), end = height - MARGIN - 30;
  const pages: Line[][] = [[]];
  let y = start + top.height;
  for (const l of lines) {
    if (y + l.height > end && pages.at(-1)!.length) { pages.push([]); y = start + top.height; }
    pages.at(-1)!.push(l); y += l.height;
  }

  const made = dispWhen(Date.now());
  const images: Uint8Array[] = [];
  const text = (v: string, x: number, at: number, style: string, colour = '#14202b', align: CanvasTextAlign = 'left') => {
    g.font = style; g.fillStyle = colour; g.textAlign = align; g.fillText(v, x, at);
  };
  const rule = (at: number, colour: string) => { g.fillStyle = colour; g.fillRect(MARGIN, at, tableWidth, 1); };
  for (const [n, page] of pages.entries()) {
    g.fillStyle = '#fff'; g.fillRect(0, 0, width, height);
    g.textBaseline = 'top';
    text(title, MARGIN, MARGIN, `700 30px ${FONT}`);
    text(heading, MARGIN, MARGIN + 42, `20px ${FONT}`, '#475569');
    if (period) text(period, MARGIN, MARGIN + 70, `20px ${FONT}`, '#475569');
    let at = start;
    for (const l of [top, ...page]) {
      if (l === top || l.paid) { g.fillStyle = l === top ? '#e8eef2' : '#d6f0de'; g.fillRect(MARGIN, at, tableWidth, l.height); }
      let x = MARGIN;
      l.cells.forEach((cell, c) => {
        const right = !l.title && (isMoney[c] && (l === top || MONEY.test(cell[0].replace(/,| [DC]r$/g, ''))));
        cell.forEach((v, i) => text(v, right ? x + widths[c] - PAD : x + PAD, at + PAD / 2 + i * lead, font(l.bold), '#14202b', right ? 'right' : 'left'));
        x += widths[c] ?? 0;
      });
      at += l.height;
      if (!l.gap) rule(at - 1, l === top ? '#94a3b8' : l.paid ? '#8fc4a1' : '#dbe2e8');
    }
    text(`Made on ${made}`, MARGIN, height - MARGIN - 14, `15px ${FONT}`, '#64748b');
    text(`Page ${n + 1} of ${pages.length}`, width - MARGIN, height - MARGIN - 14, `15px ${FONT}`, '#64748b', 'right');
    const blob = await new Promise<Blob>((done, fail) => canvas.toBlob(b => b ? done(b) : fail(new Error('Could not make the PDF')), 'image/jpeg', 0.9));
    images.push(new Uint8Array(await blob.arrayBuffer()));
  }
  return pdf(images, width, height);
}

/** A PDF whose pages are each one picture. Sizes inside are in points, 72 to the inch. */
function pdf(images: Uint8Array[], width: number, height: number): Blob {
  const w = (width * 72 / DPI).toFixed(2), h = (height * 72 / DPI).toFixed(2);
  const parts: BlobPart[] = [], offsets: number[] = [];
  let at = 0;
  const add = (p: string | Uint8Array) => { const bytes = typeof p === 'string' ? new TextEncoder().encode(p) : p; parts.push(bytes as BlobPart); at += bytes.length; };
  const object = (n: number, ...body: (string | Uint8Array)[]) => { offsets[n] = at; add(`${n} 0 obj\n`); body.forEach(add); add('\nendobj\n'); };

  // 1 is the catalogue and 2 the list of pages; then three for each page: the page, what is drawn, the picture
  add('%PDF-1.4\n');
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(2, `<< /Type /Pages /Count ${images.length} /Kids [${images.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`);
  images.forEach((image, i) => {
    const n = 3 + i * 3, draw = `q ${w} 0 0 ${h} 0 0 cm /P Do Q`;
    object(n, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /P ${n + 2} 0 R >> >> /Contents ${n + 1} 0 R >>`);
    object(n + 1, `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
    object(n + 2, `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.length} >>\nstream\n`, image, '\nendstream');
  });
  const xref = at, size = offsets.length;
  add(`xref\n0 ${size}\n0000000000 65535 f \n${offsets.slice(1).map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`);
  add(`trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}
