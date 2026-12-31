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
export const dispDate = (iso: string) => `${iso.slice(8, 10)} ${MN[+iso.slice(5, 7) - 1]} ${iso.slice(2, 4)}`;

let capture: ((rows: (string | number)[][]) => void) | undefined;
/** Runs a screen's download and returns the rows it would have written, without saving a file. */
export async function captureCsv(download: () => unknown): Promise<(string | number)[][] | undefined> {
  let rows: (string | number)[][] | undefined;
  capture = r => { rows = r; };
  try { await download(); }
  finally { capture = undefined; }
  return rows;
}

export function downloadCsv(name: string, rows: (string | number)[][]) {
  if (capture) { capture(rows); return; }
  // text starting like a formula is marked as text for spreadsheets; plain numbers, negative ones too, are left alone
  const safe = (s: string) => /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? `'${s}` : s;
  const esc = (v: string | number) => `"${safe(String(v)).replace(/"/g, '""')}"`;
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
