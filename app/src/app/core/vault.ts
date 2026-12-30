import { openDB, IDBPDatabase } from 'idb';

let dbp: Promise<IDBPDatabase> | undefined;
export const db = () => dbp ??= openDB('accounts-app', 1, { upgrade(d) { d.createObjectStore('kv'); } });
export const kvGet = async <T>(k: string): Promise<T | undefined> => (await db()).get('kv', k);
export const kvSet = async (k: string, v: unknown) => { await (await db()).put('kv', v, k); };
export const kvDel = async (k: string) => { await (await db()).delete('kv', k); };

/** Deletes every entry whose name starts with one of the prefixes. */
export async function kvPurge(...prefixes: string[]) {
  for (const k of await (await db()).getAllKeys('kv')) if (prefixes.some(p => String(k).startsWith(p))) await kvDel(String(k));
}

const b2s = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b)));
const s2b = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));

async function keyFrom(pin: string, salt: Uint8Array) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: salt as BufferSource, iterations: 310000, hash: 'SHA-256' }, base,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export interface SealedToken { user: string; salt: string; iv: string; ct: string; }

/** Keeps the user's sign-in token on the device, encrypted with their PIN. */
export async function sealToken(user: string, token: string, pin: string): Promise<SealedToken> {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyFrom(pin, salt), new TextEncoder().encode(token));
  return { user, salt: b2s(salt), iv: b2s(iv), ct: b2s(ct) };
}
export async function openToken(s: SealedToken, pin: string): Promise<string> {
  try {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: s2b(s.iv) as BufferSource }, await keyFrom(pin, s2b(s.salt)), s2b(s.ct) as BufferSource);
    return new TextDecoder().decode(pt);
  } catch { throw new Error('Wrong PIN'); }
}
