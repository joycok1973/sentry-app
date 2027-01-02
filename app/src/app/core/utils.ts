export const uuid = () => crypto.randomUUID();

/** 53-bit string hash (cyrb53), used for statement-row fingerprints. */
export function hash(str: string, seed = 0): string {
  let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

const inr = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** paise -> "1,23,456.78" */
export const money = (p: number) => inr.format(p / 100);
export const rupeesToPaise = (r: number | string) => Math.round(Number(r) * 100);
export const paiseToRupees = (p: number) => p / 100;

export const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export function fyLabelOf(date: string, startMonth: number): string {
  const y = +date.slice(0, 4), m = +date.slice(5, 7);
  const sy = m >= startMonth ? y : y - 1;
  return `${sy}-${String((sy + 1) % 100).padStart(2, '0')}`;
}
export function fyRange(label: string, startMonth: number): { from: string; to: string } {
  const sy = +label.slice(0, 4);
  const from = `${sy}-${String(startMonth).padStart(2, '0')}-01`;
  const endY = startMonth === 1 ? sy : sy + 1;
  const endM = startMonth === 1 ? 12 : startMonth - 1;
  const last = new Date(endY, endM, 0).getDate();
  return { from, to: `${endY}-${String(endM).padStart(2, '0')}-${String(last).padStart(2, '0')}` };
}
export function fyMonths(label: string, startMonth: number): string[] {
  const sy = +label.slice(0, 4), out: string[] = [];
  for (let i = 0; i < 12; i++) {
    const m0 = startMonth - 1 + i;
    out.push(`${sy + Math.floor(m0 / 12)}-${String((m0 % 12) + 1).padStart(2, '0')}`);
  }
  return out;
}
export const monthEnd = (ym: string) => {
  const last = new Date(+ym.slice(0, 4), +ym.slice(5, 7), 0).getDate();
  return `${ym}-${String(last).padStart(2, '0')}`;
};
const MN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const monthName = (ym: string) => `${MN[+ym.slice(5, 7) - 1]} ${ym.slice(0, 4)}`;
// joined by spaces that do not break, so a date is never split over two lines
export const dispDate = (iso: string) => `${iso.slice(8, 10)}\u00a0${MN[+iso.slice(5, 7) - 1]}\u00a0${iso.slice(2, 4)}`;
/** The same for a date already written out, as in reports saved earlier. */
export const oneLine = (text: string) => text.replace(/\b(\d{2}) ([A-Z][a-z]{2}) (\d{2})\b/g, '$1\u00a0$2\u00a0$3');
/** The day of a moment in this device's time, written as dispDate writes it. */
/** The line under a report's title saying what dates it covers. */
export const periodText = (from: string, to: string) => `Period: ${dispDate(from)} to ${dispDate(to)}`;
export const asOnText = (day: string) => `As on ${dispDate(day)}`;
export const dispDay = (at: string | number | Date) => { const d = new Date(at); return dispDate(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`); };
export const dispWhen = (at: string | number | Date) => `${dispDay(at)}, ${new Date(at).toLocaleTimeString('en-IN', { timeStyle: 'short' })}`;

let capture: ((rows: (string | number)[][]) => void) | undefined;
/** Runs a screen's download and returns the rows it would have written, without saving a file. */
export async function captureCsv(download: () => unknown): Promise<(string | number)[][] | undefined> {
  let rows: (string | number)[][] | undefined;
  capture = r => { rows = r; };
  try { await download(); }
  finally { capture = undefined; }
  return rows;
}

/**
 * A column of balances is marked in its heading, "Balance (+Dr / -Cr)", by the screen that makes the rows. The mark
 * is never shown: the heading reads "Balance", and where figures are shown rather than filed they carry Dr or Cr.
 */
const SIGNS = /\s*\(\+(Dr|Cr) \/ -(Dr|Cr)\)$/;
export const plainHead = (h: string | number) => String(h).replace(SIGNS, '');
export const signsOf = (h: string | number) => SIGNS.exec(String(h));
/** An amount in paise, with Dr or Cr in place of a minus sign when its column is marked. */
export const signed = (paise: number, sign: RegExpExecArray | null) => sign && paise ? `${money(Math.abs(paise))} ${sign[paise > 0 ? 1 : 2]}` : money(paise);

export function downloadCsv(name: string, rows: (string | number)[][]) {
  // screens hand over dates as stored (2026-06-01); every file, PDF and message made from them reads 01 Jun 26
  rows = rows.map(r => r.map(v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? dispDate(v) : v));
  if (capture) { capture(rows); return; }
  rows = rows.map((r, i) => i ? r : r.map(plainHead));
  // text starting like a formula is marked as text for spreadsheets; plain numbers, negative ones too, are left alone
  const safe = (s: string) => /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? `'${s}` : s;
  // spreadsheets read a date only with ordinary spaces in it
  const esc = (v: string | number) => `"${safe(String(v).replace(/\u00a0/g, ' ')).replace(/"/g, '""')}"`;
  const blob = new Blob(['\ufeff' + rows.map(r => r.map(esc).join(',')).join('\n')], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export const b64encode = (text: string) => {
  const bytes = new TextEncoder().encode(text);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
export const b64decode = (b64: string) => {
  const bin = atob(b64.replace(/\s/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
};

/** Identity of a statement row. The running balance keeps genuine repeat payments apart; a re-upload gives the same value. */
export function txnFingerprint(t: { date: string; chqNo: string; debit: number; credit: number; balance: number; narration: string }) {
  return hash([t.date, t.chqNo, t.debit, t.credit, t.balance, t.narration.toUpperCase().replace(/\s+/g, '')].join('|'));
}
