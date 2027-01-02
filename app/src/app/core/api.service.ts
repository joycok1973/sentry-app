import { Injectable, inject } from '@angular/core';
import { APP_VERSION } from '../version';
import { VersionService } from './version.service';
import { Busy, BusyKind } from './busy';
import { FyData, Master } from './models';
import { BillMatch } from './reconcile';

export class ConflictError extends Error {}
export class AuthError extends Error {}
export class NetworkError extends Error {}

export interface Change { fy?: string; area: string; action: 'Added' | 'Changed' | 'Deleted'; item: string; field?: string; old?: string; now?: string; }
export interface SaveGroup { id: number; at: string; user: string; message?: string; total: number; changes: Change[]; }
export type Role = 'admin' | 'write' | 'read';
export interface Me { user: string; role: Role; code: string; name: string; startMonth: number; }
/** A flat owner as the admin sees them: waiting until approved, then linked to the flats they may see. */
export interface FlatOwner { user: string; name: string; mobile: string; flatAsked: string; flats: string[]; approved: boolean; }
/** The part of a year's books that concerns an owner's flats. */
export interface OwnerBooks { matches?: BillMatch[]; title: string; startMonth: number; years: string[]; accounts: Record<string, string>; paidInFull?: Record<string, number>; master: Master; data: FyData; }
export interface Tenant { code: string; name: string; database: string; active: boolean; }

/** The app's own server (server/), which keeps the books in SQL Server. */
export interface FinYear { fy: string; start: string; end: string; status: 'open' | 'closed'; closedBy?: string; }

/** Money in paise. `due` is negative for a flat that has paid in advance. */
export interface DuesRow { flatNo: string; owner: string; billed: number; paid: number; due: number; monthsDue: number; }
/** A saved ledger, trial balance, income and expenditure or balance sheet: its table as it stood, the heading first. */
export interface SavedReport { id: number; title: string; fy: string; savedAt: string; savedBy: string; rows?: string[][]; }
export interface DuesReport { id: number; asOn: string; fy: string; savedAt: string; savedBy: string; flats: number; owing: number; due: number; advance: number; rows?: DuesRow[]; }

export interface AccessRow { id: number; at: string; user: string; event: string; screen: string; detail: string; address: string; }
export interface AccessEvent { event: string; screen: string; detail: string; ago: number; }

@Injectable({ providedIn: 'root' })
export class ApiService {
  private ver = inject(VersionService);
  private busy = inject(Busy);
  token = '';

  private req(path: string, init: RequestInit = {}, anonymous = false, token = this.token, quiet = false): Promise<Response> {
    // background checks show nothing; History has its own spinner and must not block its search box
    if (quiet || /^(versions|me$|history)/.test(path)) return this.send(path, init, anonymous, token);
    const kind: BusyKind = init.method === 'PUT' && path.startsWith('docs/') ? 'save' : 'wait';
    return this.busy.during(kind, async () => {
      const r = await this.send(path, init, anonymous, token);
      // read the whole answer here, so a slow download is still covered
      return new Response(r.status === 204 ? null : await r.blob().catch(() => { throw new NetworkError('Cannot reach the server'); }), { status: r.status, headers: r.headers });
    });
  }

  private async send(path: string, init: RequestInit, anonymous: boolean, token: string): Promise<Response> {
    let r: Response;
    try {
      r = await fetch(`api/${path}`, {
        ...init, cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'X-App-Version': APP_VERSION, ...(anonymous ? {} : { Authorization: `Bearer ${token}` }) },
      });
    } catch { throw new NetworkError('Cannot reach the server'); }
    if (r.status === 426) {   // the server has a newer release: block the screen until this copy updates
      this.ver.latest.set((await r.json().catch(() => null))?.version ?? 'newer');
      throw new Error('Update the app to continue');
    }
    if ([502, 503, 504].includes(r.status)) throw new NetworkError('Cannot reach the server');
    if (r.status === 401) throw new AuthError(anonymous ? 'Wrong username or password' : 'Signed out. Sign in again with your password.');
    if (r.status === 403) throw new AuthError('Your account is read-only');
    if (r.status === 409) throw new ConflictError('Someone else saved first');
    return r;
  }

  private async json<T>(path: string, init?: RequestInit, anonymous = false, token = this.token, quiet = false): Promise<T> {
    const r = await this.req(path, init, anonymous, token, quiet);
    if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? `Server error ${r.status}`);
    return r.json();
  }

  login(code: string, user: string, password: string) {
    return this.json<{ token: string; user: string; role: Role | 'owner'; code: string; name: string; startMonth: number; pending?: boolean }>(
      'login', { method: 'POST', body: JSON.stringify({ code, user, password }) }, true);
  }

  // ---------- reconciliation ----------
  billMatches() { return this.json<BillMatch[]>('bill-matches', undefined, false, this.token, true); }
  saveBillMatches(flat: string, matches: BillMatch[]) { return this.json('bill-matches', { method: 'PUT', body: JSON.stringify({ flat, matches }) }); }

  // ---------- flat owners ----------
  register(b: { code: string; name: string; flat: string; mobile: string; user: string; password: string }) {
    return this.json('register', { method: 'POST', body: JSON.stringify(b) }, true);
  }
  ownerStatement(token: string, fy?: string) { return this.json<OwnerBooks>(`owner/statement${fy ? '?fy=' + encodeURIComponent(fy) : ''}`, {}, false, token); }
  async ownerLogout(token: string) { await this.req('owner/logout', { method: 'POST' }, false, token); }
  owners(quiet = false) { return this.json<FlatOwner[]>('owners', undefined, false, this.token, quiet); }
  addOwner(b: { user: string; password: string; flats: string[]; name: string; mobile: string }) { return this.json('owners', { method: 'POST', body: JSON.stringify(b) }); }
  /** Approves or changes a registration: flats for a flat owner, or a staff role. */
  saveOwner(user: string, flats: string[], password: string, role: Role | 'owner' = 'owner') {
    return this.json(`owners/${encodeURIComponent(user)}`, { method: 'PUT', body: JSON.stringify({ flats, password, role }) });
  }
  removeOwner(user: string) { return this.json(`owners/${encodeURIComponent(user)}`, { method: 'DELETE' }); }
  me() { return this.json<Me>('me'); }

  // ---------- financial years ----------
  years(quiet = false) { return this.json<FinYear[]>('years', undefined, false, this.token, quiet); }
  addYear(fy: string) { return this.json('years', { method: 'POST', body: JSON.stringify({ fy }) }); }
  setYearStatus(fy: string, status: 'open' | 'closed') {
    return this.json(`years/${encodeURIComponent(fy)}`, { method: 'PUT', body: JSON.stringify({ status }) });
  }

  // ---------- saved flat dues reports ----------
  duesReports() { return this.json<DuesReport[]>('dues-reports'); }
  duesReport(id: number) { return this.json<DuesReport>(`dues-reports/${id}`); }
  saveDuesReport(asOn: string, fy: string, rows: DuesRow[]) { return this.json<{ id: number }>('dues-reports', { method: 'POST', body: JSON.stringify({ asOn, fy, rows }) }); }
  deleteDuesReport(id: number) { return this.json(`dues-reports/${id}`, { method: 'DELETE' }); }
  savedReports() { return this.json<SavedReport[]>('reports'); }
  savedReport(id: number) { return this.json<SavedReport>(`reports/${id}`); }
  saveReport(title: string, fy: string, rows: string[][]) { return this.json<{ id: number }>('reports', { method: 'POST', body: JSON.stringify({ title, fy, rows }) }); }
  deleteReport(id: number) { return this.json(`reports/${id}`, { method: 'DELETE' }); }

  // ---------- users of this association (admins only) ----------
  users() { return this.json<{ user: string; role: Role }[]>('users'); }
  addUser(user: string, password: string, role: Role) {
    return this.json('users', { method: 'POST', body: JSON.stringify({ user, password, role }) });
  }
  changeUser(user: string, password: string, role: Role) {
    return this.json(`users/${encodeURIComponent(user)}`, { method: 'PUT', body: JSON.stringify({ user, password, role }) });
  }
  removeUser(user: string) { return this.json(`users/${encodeURIComponent(user)}`, { method: 'DELETE' }); }

  // ---------- backup (admins only) ----------
  async backup() {
    const r = await this.req('backup');
    if (!r.ok) throw new Error(`Could not take the backup (${r.status})`);
    return r.blob();
  }
  async sqlBackup() {
    const r = await this.req('backup/sql');
    if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? `Could not take the backup (${r.status})`);
    return r.blob();
  }
  restore(text: string) { return this.json('backup', { method: 'POST', body: text }); }

  // ---------- platform administrator (its own token, separate from any association) ----------
  adminLogin(user: string, password: string) {
    return this.json<{ token: string }>('admin/login', { method: 'POST', body: JSON.stringify({ user, password }) }, true);
  }
  tenants(token: string) { return this.json<Tenant[]>('admin/tenants', {}, false, token); }
  createTenant(token: string, t: { code: string; name: string; admin: string; password: string; startMonth: number }) {
    return this.json('admin/tenants', { method: 'POST', body: JSON.stringify(t) }, false, token);
  }
  setTenantActive(token: string, code: string, active: boolean) {
    return this.json(`admin/tenants/${encodeURIComponent(code)}`, { method: 'PUT', body: JSON.stringify({ active }) }, false, token);
  }
  async logout() { await this.req('logout', { method: 'POST' }); }

  // ---------- access log ----------
  /** Sent quietly; `keepalive` lets it finish while the page is closing. */
  async addAccess(events: AccessEvent[]) { await this.req('access', { method: 'POST', body: JSON.stringify({ events }), keepalive: true }, false, this.token, true); }
  accessLog(q: { before?: number; take?: number; user?: string; what?: string; from?: string; to?: string }) {
    const p = new URLSearchParams(Object.entries(q).filter(([, v]) => v).map(([k, v]) => [k, String(v)]));
    return this.json<{ rows: AccessRow[]; more: boolean; users: string[] }>(`access?${p}`);
  }

  listDir() { return this.json<string[]>('docs'); }
  /** The version number of each data set; cheap enough to ask often. */
  versions() { return this.json<Record<string, number>>('versions'); }

  /** `quiet` is for re-reading in the background: the screen stays usable. */
  async getFile(name: string, quiet = false): Promise<{ text: string; version: string } | null> {
    const r = await this.req(`docs/${name}`, {}, false, this.token, quiet);
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`Server error ${r.status}`);
    return r.json();
  }

  async putFile(name: string, text: string, version: string | undefined, message: string): Promise<string> {
    return (await this.json<{ version: string }>(`docs/${name}`, { method: 'PUT', body: JSON.stringify({ text, version, message }) })).version;
  }

  /** Who changed what, newest first. */
  history(page: number, f: { area: string; user: string; q: string }) {
    return this.json<SaveGroup[]>(`history?${new URLSearchParams({ page: String(page), ...f })}`);
  }
  historyFilters() { return this.json<{ areas: string[]; users: string[] }>('history/filters'); }

  // ---------- attachments ----------
  async putBase64(path: string, content: string): Promise<void> {
    const r = await this.req(`files?path=${encodeURIComponent(path)}`, { method: 'PUT', body: JSON.stringify({ content }) });
    if (!r.ok) throw new Error(`Could not upload the file (${r.status})`);
  }
  async getBlob(path: string): Promise<Blob> {
    const r = await this.req(`files?path=${encodeURIComponent(path)}`);
    if (!r.ok) throw new Error(r.status === 404 ? 'File not found on the server' : `Server error ${r.status}`);
    return r.blob();
  }
}
