/**
 * A flat owner's sign-in on this device. It is kept apart from the staff session: an owner's token opens only their
 * own statement, and the books are never loaded.
 */
export interface OwnerSession { token: string; user: string; code: string; name: string; }

const KEY = 'owner';

export const ownerSession = {
  get(): OwnerSession | null {
    try { return JSON.parse(localStorage.getItem(KEY) ?? 'null'); } catch { return null; }
  },
  set(s: OwnerSession) { localStorage.setItem(KEY, JSON.stringify(s)); },
  clear() { localStorage.removeItem(KEY); },
};
