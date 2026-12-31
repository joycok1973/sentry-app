/** A table drawn as a PNG picture, to send through the phone's share list. */
/** `color` names one of the app's colour settings, such as `--out`. */
export interface ImageCell { text: string; note?: string; color?: string; }
export interface ImageTable {
  title: string; subtitle: string;
  columns: { head: string; width: number; right?: boolean }[];
  rows: ImageCell[][];
  total: ImageCell[];
}

export function tableImage(t: ImageTable): Promise<Blob> {
  const pad = 24, font = 'system-ui, "Segoe UI", Roboto, sans-serif';
  const width = pad * 2 + t.columns.reduce((s, c) => s + c.width, 0);
  const tall = (row: ImageCell[]) => row.some(c => c.note) ? 56 : 40;
  const height = 100 + 36 + t.rows.reduce((s, r) => s + tall(r), 0) + tall(t.total) + pad;
  const canvas = document.createElement('canvas');
  const scale = Math.min(2, Math.sqrt(14_000_000 / (width * height)));   // phones refuse very large pictures
  canvas.width = Math.round(width * scale); canvas.height = Math.round(height * scale);
  const g = canvas.getContext('2d')!;
  // the screen's own colours, light or dark, so the picture looks like what was on it
  const css = getComputedStyle(document.documentElement);
  const colour = (name: string) => css.getPropertyValue(name).trim();
  const ink = colour('--ink'), muted = colour('--muted'), border = colour('--line');
  g.scale(scale, scale);
  g.fillStyle = colour('--card'); g.fillRect(0, 0, width, height);
  g.textBaseline = 'middle';

  const write = (text: string, x: number, y: number, max: number, size: number, color: string, weight = 400, right = false) => {
    g.font = `${weight} ${size}px ${font}`; g.fillStyle = color; g.textAlign = right ? 'right' : 'left';
    g.fillText(text, x, y, max);
  };
  const line = (y: number, color: string, thick = 1) => { g.fillStyle = color; g.fillRect(pad, y, width - pad * 2, thick); };
  const draw = (cells: ImageCell[], y: number, size: number, color: string, weight: number) => {
    let x = pad;
    cells.forEach((c, i) => {
      const col = t.columns[i], at = col.right ? x + col.width - 6 : x + 6, max = col.width - 12;
      write(c.text, at, y + 20, max, size, c.color ? colour(c.color) : color, weight, col.right);
      if (c.note) write(c.note, at, y + 40, max, 13, muted, 400, col.right);
      x += col.width;
    });
  };

  write(t.title, pad, 36, width - pad * 2, 20, ink, 700);
  write(t.subtitle, pad, 68, width - pad * 2, 15, muted);
  let y = 92;
  draw(t.columns.map(c => ({ text: c.head.toUpperCase() })), y, 13, muted, 700);
  y += 40; line(y, border);
  for (const row of t.rows) { draw(row, y, 16, ink, 400); y += tall(row); line(y, border); }
  line(y, ink, 2);
  draw(t.total, y + 2, 16, ink, 700);

  return new Promise((done, fail) => canvas.toBlob(b => b ? done(b) : fail(new Error('Could not make the picture')), 'image/png'));
}
