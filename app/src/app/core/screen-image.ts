/**
 * A picture of what the screen shows: the page is copied with the app's own styles and drawn by the browser, so it has
 * the same layout and colours. Buttons and filters are left out. The whole page is taken, not only the part in view.
 */
export async function screenImage(title: string, heading: string): Promise<Blob> {
  const page = document.querySelector<HTMLElement>('.page');
  if (!page) throw new Error('There is nothing to share yet');
  // a table that has to be scrolled sideways on screen is shown whole
  const width = page.clientWidth + Math.max(0, ...[...page.querySelectorAll('table')].map(t => t.offsetWidth - t.parentElement!.clientWidth));

  const copy = page.cloneNode(true) as HTMLElement;
  copyValues(page, copy);
  copy.querySelectorAll('.row-btns, .seg, .banner, button, app-sheet').forEach(e => e.remove());
  copy.style.padding = '8px 14px 14px';

  const root = getComputedStyle(document.documentElement), body = getComputedStyle(document.body);
  const holder = document.createElement('div');
  // the colours in use now (light or dark) are written onto the copy
  let style = `width:${width}px;background:${root.getPropertyValue('--bg')};color:${root.getPropertyValue('--ink')};font:${body.fontSize}/1.4 ${body.fontFamily};`;
  for (const name of ['--bg', '--card', '--ink', '--muted', '--line', '--brand', '--brand-ink', '--brand-soft', '--in', '--out', '--warn', '--warn-soft', '--out-soft', '--in-soft', '--radius', '--tab-h'])
    style += `${name}:${root.getPropertyValue(name)};`;
  holder.setAttribute('style', style);
  const head = document.createElement('div');
  head.setAttribute('style', 'padding:14px 14px 0');
  head.append(line(title, 'font-size:17px;font-weight:700'), line(heading, 'font-size:13px;color:var(--muted)'));
  holder.append(head, copy);

  // measured off screen at the width it had
  holder.style.position = 'fixed'; holder.style.left = '-10000px'; holder.style.top = '0';
  document.body.appendChild(holder);
  const height = Math.ceil(holder.getBoundingClientRect().height);
  holder.remove();
  holder.style.position = holder.style.left = holder.style.top = '';

  const css = [...document.styleSheets].flatMap(s => { try { return [...s.cssRules].map(r => r.cssText); } catch { return []; } }).join('\n');
  const sheet = document.createElement('style');
  sheet.textContent = css;
  holder.prepend(sheet);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject width="100%" height="100%">${new XMLSerializer().serializeToString(holder)}</foreignObject></svg>`;

  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await image.decode();
  const canvas = document.createElement('canvas');
  const scale = Math.min(2, Math.sqrt(14_000_000 / (width * height)));   // phones refuse very large pictures
  canvas.width = Math.round(width * scale); canvas.height = Math.round(height * scale);
  const g = canvas.getContext('2d')!;
  g.scale(scale, scale);
  g.drawImage(image, 0, 0);
  return new Promise((done, fail) => canvas.toBlob(b => b ? done(b) : fail(new Error('Could not make the picture')), 'image/png'));
}

function line(text: string, style: string) {
  const d = document.createElement('div');
  d.textContent = text;
  d.setAttribute('style', style);
  return d;
}

/** A copy of a page does not carry what is typed or chosen: inside a table or list it becomes text, elsewhere it is a filter and goes. */
function copyValues(from: HTMLElement, to: HTMLElement) {
  const fields = 'input, select, textarea';
  const originals = from.querySelectorAll<HTMLInputElement | HTMLSelectElement>(fields);
  to.querySelectorAll<HTMLElement>(fields).forEach((field, i) => {
    const o = originals[i];
    if (!field.closest('table, .list')) { (field.closest('label') ?? field).remove(); return; }
    const shown = o instanceof HTMLSelectElement ? o.selectedOptions[0]?.textContent ?? '' : o.type === 'checkbox' ? (o as HTMLInputElement).checked ? '✓' : '' : o.value;
    field.replaceWith(document.createTextNode(shown));
  });
}
