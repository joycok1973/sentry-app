import { Money, partyLines, directLines } from './parties';
import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { ConfigService, DEFAULT_MAINTENANCE } from './config.service';
import { ApiService, AuthError, ConflictError, FinYear, Me, NetworkError, Role } from './api.service';
import { AccessTrail } from './access.service';
import { BankTxn, Demand, Fd, Flat, FyData, Invoice, Ledger, Master, OpeningBal, Rec, Split, Vendor } from './models';
import { Side } from './models';
import { canon, mergeDoc } from './merge';
import { newFy, newMaster } from './seed';
import { buildLines, carryForwardLines, primaryBank } from './ledger-engine';
import { ParsedStatement } from './statement-parser';
import { payerKeys, suggest } from './tagging';
import { VersionService } from './version.service';
import { ReportNav } from './report-nav';
import { Trail } from './trail';
import { fyLabelOf, fyMonths, fyRange, hash, txnFingerprint, uuid, todayIso } from './utils';
import { PreparedFile, safeName, toAttachment } from './attach';
import { ownerSession } from './owner-session';
import { SealedToken, kvDel, kvGet, kvPurge, kvSet, openToken, sealToken } from './vault';

type SyncState = 'synced' | 'pending' | 'saving' | 'offline' | 'error';
type Target = 'master' | 'fy';
const TOKEN_KEY = 'session';
const OFFLINE_MSG = 'Cannot reach the server';
interface Saved<T> { data: T; version?: string; }
const REFRESH_MS = 30_000;

export interface ImportSummary {
  total: number; added: number; duplicates: number; otherYear: number; warnings: string[];
  opening?: number; importId?: string; fileSeen: boolean; autoTagged: number;
}

@Injectable({ providedIn: 'root' })
export class Store {
  private cfgSvc = inject(ConfigService);
  private api = inject(ApiService);
  private access = inject(AccessTrail);
  private ver = inject(VersionService);
  private reportNav = inject(ReportNav);
  private trail = inject(Trail);

  readonly master = signal<Master | null>(null);
  readonly fy = signal<FyData | null>(null);
  readonly user = signal('');
  readonly perm = signal<Role>('read');
  readonly fyLabel = signal('');
  readonly sync = signal<SyncState>('synced');
  readonly syncMsg = signal('');
  readonly needsInit = signal(false);
  readonly offline = signal(false);   // server unreachable: the app cannot be used

  readonly years = signal<FinYear[]>([]);
  readonly switching = signal(false);   // the screen is rebuilt for the new year
  readonly yearClosed = computed(() => this.years().some(y => y.fy === this.fyLabel() && y.status === 'closed'));
  readonly canEdit = computed(() => this.perm() !== 'read' && !this.offline() && !this.yearClosed());
  readonly ready = computed(() => !!this.master() && !!this.fy());
  readonly cfg = () => this.cfgSvc.cfg;
  readonly defaultMaintenance = computed(() => Number(this.master()?.settings?.['defaultMaintenance'] ?? DEFAULT_MAINTENANCE));
  /** How far this year's reports reach: today, or the year's last day once it is over. */
  lastDay() { const t = todayIso(), r = this.range(); return t > r.to ? r.to : t < r.from ? r.from : t; }
  readonly range = computed(() => fyRange(this.fyLabel() || fyLabelOf(new Date().toISOString().slice(0, 10), this.cfg().fyStartMonth), this.cfg().fyStartMonth));
  readonly months = computed(() => fyMonths(this.fyLabel(), this.cfg().fyStartMonth));
  readonly lines = computed(() => {
    const m = this.master(), f = this.fy();
    return m && f ? buildLines(m, f, this.range().from) : [];
  });
  readonly invoices = computed(() => (this.master()?.invoices ?? []).filter(i => !i.deleted)
    .sort((a, b) => a.date.localeCompare(b.date)));
  readonly vendors = computed(() => (this.master()?.vendors ?? []).filter(v => !v.deleted)
    .sort((a, b) => a.name.localeCompare(b.name)));
  /** Other years' entries, read when vendor balances are shown: what is owed does not restart each year. */
  private readonly otherYears = signal<FyData[] | null>(null);
  /** Money in and out that belongs to a party, in every year, or null until the other years have been read. */
  readonly vendorPayments = computed<Money[] | null>(() => {
    const other = this.otherYears(), cur = this.fy();
    if (!other || !cur) return null;
    const ledgers = this.ledgerMap();
    const mine = (ledgerId: string | undefined, vendorId: string | undefined) => !!vendorId || !!(ledgerId && ledgers.get(ledgerId)?.party);
    return [...other.filter(d => d.fy !== cur.fy), cur].flatMap(d => [
      ...d.bankTxns.filter(t => !t.deleted).flatMap(t => {
        const ledgerId = t.status === 'tagged' ? t.ledgerId : undefined;
        if (!mine(ledgerId, t.vendorId)) return [];
        const base = { vendorId: t.vendorId, ledgerId, date: t.date, out: t.debit > 0, text: t.narration || t.reference, mode: 'Bank' as const };
        return t.splits?.length ? t.splits.map(s => ({ ...base, vendorId: s.vendorId, flatNo: s.flatNo, amount: s.amount })) : [{ ...base, flatNo: t.flatNo, amount: t.debit || t.credit }];
      }),
      ...d.manualTxns.filter(t => !t.deleted && mine(t.ledgerId, t.vendorId))
        .flatMap(t => {
          const base = { vendorId: t.vendorId, flatNo: t.flatNo, ledgerId: t.ledgerId, date: t.date, amount: t.amount, out: t.type === 'expense', text: t.narration, mode: 'Cash' as const };
          return t.splits?.length ? t.splits.map(s => ({ ...base, vendorId: s.vendorId, flatNo: s.flatNo, amount: s.amount })) : [base];
        }),
    ]);
  });
  /** The open year's receivable and payable accounts, party by party. */
  readonly partyLines = computed(() => partyLines(this.lines(), this.ledgerMap()));
  /** The open year's payments and receipts that name a party but are in no receivable or payable account. */
  readonly directLines = computed(() => directLines(this.lines(), this.ledgerMap()));
  partyName(key: string) {
    const id = key.slice(2);
    return key.startsWith('v:') ? this.vendorName(id) : key ? 'Flat ' + id : '';
  }
  /** Accounts a bill of this kind can be kept in; flats can also be billed on the MMC account. */
  partyAccounts(side: Side, flat = false) {
    return (this.master()?.ledgers ?? []).filter(l => !l.deleted && l.active && (l.party === side || (flat && side === 'receivable' && l.id === 'MAINT_RECV')));
  }
  /** Books made before receivables and payables get one account of each. */
  ensurePartyAccounts() {
    const add = [
      { id: 'AP_SUPPLIERS', name: 'Supplier Payables', type: 'liability' as const, group: 'Current Liabilities', party: 'payable' as const },
      { id: 'AR_OTHERS', name: 'Other Receivables', type: 'asset' as const, group: 'Receivables', party: 'receivable' as const },
    ].filter(a => !(this.master()?.ledgers ?? []).some(l => l.id === a.id || (!l.deleted && l.party === a.party)));   // never over one already there
    if (!add.length || !this.canEdit()) return;
    this.editMaster('Receivable and payable accounts', m => { for (const a of add) this.upsert(m.ledgers, { ...a, code: a.id, active: true, rev: 0, updatedAt: '', updatedBy: '' }); });
  }
  async loadVendorPayments() {
    const docs = await Promise.all(this.years().map(async y => {
      const r = await this.api.getFile(`fy-${y.fy}.json`, true);
      return r ? JSON.parse(r.text) as FyData : null;
    }));
    this.otherYears.set(docs.filter(d => !!d));
  }
  /** "Flat" and "Other", then the ones added here. */
  readonly subTypes = computed<string[]>(() => {
    let added: string[] = [];
    try { added = JSON.parse(String(this.master()?.settings?.['partySubTypes'] ?? '[]')); } catch { /* none */ }
    return ['Flat', 'Other', ...added];
  });
  addSubType(name: string) {
    const added = [...this.subTypes().slice(2), name];
    this.editMaster('Party sub type', m => { m.settings = { ...m.settings, partySubTypes: JSON.stringify(added) }; });
  }
  /** An opening balance of this party in any year. Other years count once they have been read. */
  vendorHasOpening(id: string) {
    const cur = this.fy();
    return [...(this.otherYears() ?? []).filter(d => d.fy !== cur?.fy), cur].some(d => d?.openingBalances?.some(o => !o.deleted && o.vendorId === id));
  }
  /** Whether any year has an entry, opening balance or bill under this account. */
  accountUsed(id: string) {
    const cur = this.fy();
    return [...(this.otherYears() ?? []).filter(d => d.fy !== cur?.fy), cur].some(d => !!d && (
      d.bankTxns.some(t => !t.deleted && t.ledgerId === id) || d.manualTxns.some(t => !t.deleted && t.ledgerId === id)
      || d.openingBalances.some(o => !o.deleted && o.ledgerId === id && (!!o.debit || !!o.credit))))
      || this.invoices().some(i => i.accountId === id || i.headId === id);
  }
  /** Takes a deposit and its account off the books, with anything that would tag to that account by itself. */
  removeDeposit(fd: Fd) {
    this.editMaster('Delete deposit', m => {
      this.remove(m.fds, fd.id); this.remove(m.ledgers, fd.ledgerId);
      for (const r of m.rules.filter(x => x.ledgerId === fd.ledgerId)) this.remove(m.rules, r.id);
      for (const p of m.payerMap.filter(x => x.ledgerId === fd.ledgerId)) this.remove(m.payerMap, p.id);
    });
  }
  vendorName(id?: string) { return this.vendors().find(v => v.id === id)?.name ?? ''; }
  saveVendor(v: Vendor) { this.editMaster('Party', m => this.upsert(m.vendors ??= [], v)); }
  removeVendor(id: string) { this.editMaster('Delete party', m => this.remove(m.vendors ?? [], id)); }
  /** Links a bank payment to a vendor, or removes the link. */
  setVendor(id: string, vendorId: string | undefined) {
    const cur = this.fy()!.bankTxns.find(x => x.id === id);
    if (!cur || (cur.vendorId ?? '') === (vendorId ?? '')) return;
    this.editFy('Link vendor', d => { const t = d.bankTxns.find(x => x.id === id); if (t) { t.vendorId = vendorId || undefined; this.stamp(t); } });
  }

  readonly ledgerMap = computed(() => new Map((this.master()?.ledgers ?? []).map(l => [l.id, l])));
  readonly flatsList = computed(() => (this.master()?.flats ?? []).filter(f => !f.deleted && f.active)
    .sort((a, b) => a.flatNo.localeCompare(b.flatNo, undefined, { numeric: true })));

  private stored: Partial<Record<Target, string>> = {};
  /** What the server last confirmed, in memory only, to go back to when a save fails. */
  private saved: { master?: Saved<Master>; fy?: Saved<FyData> } = {};
  private dirty: Record<Target, boolean> = { master: false, fy: false };
  private msgs: string[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private flushing: Promise<void> | undefined;
  private edits: Record<Target, number> = { master: 0, fy: 0 };   // bumped on every local change
  private pinSealed: SealedToken | undefined;

  constructor() {
    // keep this screen in step with the server
    // the books are never stored on the device; this removes copies made by earlier versions
    kvPurge('cache:', 'perm:').catch(() => {});
    if (!navigator.onLine) this.goOffline();
    addEventListener('online', () => this.retry());
    addEventListener('offline', () => this.goOffline());
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') this.refresh(); });
    setInterval(() => { if (document.visibilityState === 'visible') this.refresh(); }, REFRESH_MS);
    addEventListener('beforeunload', e => { if (this.dirty.master || this.dirty.fy) e.preventDefault(); });   // still saving
    effect(() => {
      const s = this.master()?.settings;
      if (s?.['appTitle'] && s['tenantName']) this.cfgSvc.setNames(String(s['appTitle']), String(s['tenantName']));
    });
  }

  ledgerName = (id?: string) => (id ? this.ledgerMap().get(id)?.name ?? id : '');

  // ---------- login ----------
  async sealedUser(): Promise<string | undefined> {
    this.pinSealed = await kvGet<SealedToken>(TOKEN_KEY);
    return this.pinSealed?.user;
  }

  async loginWithPassword(code: string, username: string, password: string, pin: string): Promise<'owner' | 'staff'> {
    const r = await this.api.login(code.trim(), username.trim(), password);
    if (r.pending) throw new Error('This registration is waiting for approval. Please contact the association.');
    // a flat owner gets a session of its own; none of the books are loaded
    if (r.role === 'owner') { ownerSession.set({ token: r.token, user: r.user, code: r.code, name: r.name }); return 'owner'; }
    this.api.token = r.token;
    // only the session token is kept on the device, never the password
    if (pin) await kvSet(TOKEN_KEY, await sealToken(`${r.code}/${r.user}`, r.token, pin));
    else await this.forgetPin();   // signing in without a PIN must not leave an old one behind
    this.cfgSvc.setNames(r.name, r.code);
    this.cfgSvc.setStartMonth(r.startMonth);
    await this.start(r.user, r.role);
    return 'staff';
  }

  async forgetPin() { await kvDel(TOKEN_KEY); this.pinSealed = undefined; }

  async loginWithPin(pin: string) {
    const sealed = this.pinSealed ?? await kvGet<SealedToken>(TOKEN_KEY);
    if (!sealed) throw new Error('No saved login on this device');
    this.api.token = await openToken(sealed, pin);
    let me: Me;
    try { me = await this.api.me(); }
    catch (e) { if (e instanceof NetworkError) this.goOffline(); throw e; }
    this.cfgSvc.setNames(me.name, me.code);
    this.cfgSvc.setStartMonth(me.startMonth);
    this.access.note('Signed in', '', 'with PIN');
    await this.start(me.user, me.role);
  }

  currentYear() { return fyLabelOf(new Date().toISOString().slice(0, 10), this.cfg().fyStartMonth); }
  /** The year before the open one, or '' when the books have none. */
  previousYear() {
    const sy = +this.fyLabel().slice(0, 4) - 1;
    const label = `${sy}-${String((sy + 1) % 100).padStart(2, '0')}`;
    return this.years().some(y => y.fy === label) ? label : '';
  }
  /** Bank entries of another year, for looking up only; read quietly and never saved back. */
  async bankTxnsOf(fy: string): Promise<BankTxn[]> {
    const r = await this.api.getFile(`fy-${fy}.json`, true);
    return r ? (JSON.parse(r.text) as FyData).bankTxns.filter(t => !t.deleted) : [];
  }
  async loadYears(quiet = false) { this.years.set(await this.api.years(quiet)); }

  /** Opens this year, or the latest open one when this year has not been added yet. */
  private async start(user: string, perm: Role) {
    this.user.set(user); this.perm.set(perm);
    await this.loadYears();
    const all = this.years(), cur = this.currentYear();   // newest first
    const fy = (all.find(y => y.fy === cur) ?? all.find(y => y.status === 'open') ?? all[0])?.fy ?? cur;
    await kvSet('prefs', { user, fy });
    await this.loadYear(fy);
  }

  async switchYear(fy: string) {
    if (fy === this.fyLabel()) return;
    this.switching.set(true);
    try { await this.loadYear(fy); }
    catch (e) { alert(e instanceof Error ? e.message : 'Could not open that year'); }
    finally { this.reportNav.newYear(); this.switching.set(false); }
  }

  async loadYear(fy: string) {
    await this.flush();
    await this.loadYears().catch(() => {});
    let m: { text: string; version: string } | null, f: { text: string; version: string } | null;
    try {
      m = await this.api.getFile('master.json');
      f = await this.api.getFile(`fy-${fy}.json`);
    } catch (e) {
      if (!(e instanceof NetworkError)) throw e;
      this.goOffline();
      if (this.ready()) return;   // stay on the year already open
      throw e;
    }
    this.offline.set(false);
    if (this.fyLabel() && this.fyLabel() !== fy) this.trail.barrier();
    this.fyLabel.set(fy);
    this.stored.master = m?.version; this.stored.fy = f?.version;
    this.dirty.master = this.dirty.fy = false;
    this.saved = {};
    this.fy.set(null);
    if (!m) { this.needsInit.set(true); this.master.set(null); return; }
    this.needsInit.set(false);
    const master = JSON.parse(m.text) as Master;
    master.invoices ??= [];
    this.master.set(master);
    this.saved.master = { data: master, version: m.version };
    if (f) {   // older files had only the bank text in `narration`
      const fyData = JSON.parse(f.text) as FyData;
      for (const t of fyData.bankTxns) if (t.reference === undefined) t.reference = t.narration;
      fyData.flatDues ??= [];
      this.fy.set(fyData);
      this.saved.fy = { data: fyData, version: f.version };
      this.setSync('synced', '');
    } else {
      this.fy.set(newFy(fy));
      if (this.canEdit()) this.markDirty('fy', `Start financial year ${fy}`); else this.setSync('synced', '');
    }
  }

  async initBooks(bankName: string, accountNo: string, ifsc: string) {
    if (!this.needsInit()) return;   // never over books that exist
    const master = newMaster(bankName, accountNo, ifsc);
    master.settings = { ...master.settings, fyStartMonth: this.cfg().fyStartMonth };   // saving replaces the stored settings
    this.master.set(master);
    this.needsInit.set(false);
    if (!this.fy()) this.fy.set(newFy(this.fyLabel()));
    this.markDirty('master', 'Initialise books');
    this.markDirty('fy', `Start financial year ${this.fyLabel()}`);
  }

  /** `forget` also removes the PIN sign-in from this device. */
  async logout(forget = false) {
    await this.flush();
    this.access.note('Signed out', '', forget ? 'and forgot this device' : '');
    await this.access.flush();
    this.access.reset();
    // a PIN keeps the session usable for next time; without one it ends here
    if (forget || !await this.sealedUser()) await this.api.logout().catch(() => {});
    if (forget) { await kvDel(TOKEN_KEY); this.pinSealed = undefined; }
    this.api.token = '';
    this.saved = {};
    this.otherYears.set(null);
    this.master.set(null); this.fy.set(null); this.user.set('');
  }

  // ---------- mutations ----------
  stamp<T extends Rec>(r: T): T { r.rev = (r.rev ?? 0) + 1; r.updatedAt = new Date().toISOString(); r.updatedBy = this.user(); return r; }

  editFy(msg: string, fn: (d: FyData) => void) {
    if (this.refused()) return;
    const d = structuredClone(this.fy()!); fn(d); this.fy.set(d); this.markDirty('fy', msg);
  }
  editMaster(msg: string, fn: (m: Master) => void) {
    if (this.refused()) return;
    const m = structuredClone(this.master()!); fn(m); this.master.set(m); this.markDirty('master', msg);
  }
  private warned = 0;
  private failures = 0;
  /** Waits for the changes just made to reach the server. False if they were not kept (the user has been told why). */
  async settled(): Promise<boolean> {
    const before = this.failures;
    while ((this.dirty.master || this.dirty.fy) && this.failures === before && this.ready() && this.perm() !== 'read') await this.flush();
    return this.failures === before && !this.dirty.master && !this.dirty.fy && this.canEdit();
  }
  /** True when a change cannot be made now; says why when the server is the reason. */
  private refused(): boolean {
    if (this.canEdit()) return false;
    if (this.yearClosed() && this.perm() !== 'read' && !this.offline()) alert(`Not saved: ${this.fyLabel()} is closed.`);
    if (this.offline() && Date.now() - this.warned > 2000) { this.warned = Date.now(); alert('Not saved: cannot reach the server. Try again when it is back.'); }
    return true;
  }
  upsert<T extends Rec>(arr: T[], rec: T) {
    const i = arr.findIndex(x => x.id === rec.id);
    this.stamp(rec);
    if (i >= 0) arr[i] = rec; else arr.push(rec);
  }
  remove<T extends Rec>(arr: T[], id: string) {
    const r = arr.find(x => x.id === id); if (r) { r.deleted = true; this.stamp(r); }
  }

  // ---------- domain actions ----------
  importStatement(p: ParsedStatement, fileName: string, fileHash: string, autoTag = true): ImportSummary {
    const fy = this.fy()!, master = this.master()!, label = this.fyLabel(), sm = this.cfg().fyStartMonth;
    const bankLedgerId = primaryBank(master);   // the one place to choose the bank, once there is more than one
    const seen = new Set(fy.bankTxns.filter(t => (t.bankLedgerId || bankLedgerId) === bankLedgerId).map(t => t.fp));
    const importId = uuid();
    const fresh: BankTxn[] = [];
    let dup = 0, other = 0;
    for (const t of p.txns) {
      if (fyLabelOf(t.date, sm) !== label) { other++; continue; }
      const fp = txnFingerprint(t);
      if (seen.has(fp)) { dup++; continue; }
      seen.add(fp);
      const bt: BankTxn = {
        id: uuid(), fp, importId, bankLedgerId, date: t.date, chqNo: t.chqNo, reference: t.narration, narration: t.narration, cod: t.cod,
        debit: t.debit, credit: t.credit, balance: t.balance, status: 'untagged', rev: 0, updatedAt: '', updatedBy: '',
      };
      bt.payerKey = payerKeys(bt)[0];
      fresh.push(bt);
    }
    const history = fy.bankTxns.filter(t => !t.deleted);
    let autoTagged = 0;
    fresh.forEach((t, i) => {
      const s = suggest(t, master, history);
      if (s) { t.suggestedLedgerId = s.ledgerId; t.suggestedFlatNo = s.flatNo; t.confidence = s.confidence; t.reason = s.reason; }
      // tag straight away when it matches something tagged before with high confidence (and a flat is known where one is needed)
      if (autoTag && s && s.confidence >= 0.9 && !master.ledgers.find(l => l.id === s.ledgerId)?.party && (!master.ledgers.find(l => l.id === s.ledgerId)?.isFlatLedger || s.flatNo || s.noFlatOk)) {
        t.ledgerId = s.ledgerId; t.flatNo = s.flatNo; t.status = 'tagged'; t.tagSource = 'auto'; autoTagged++;
      }
      if (/^CHARGES FOR/i.test(t.reference)) {   // pair a bank charge with the adjacent NEFT
        const next = fresh[i + 1], prev = fresh[i - 1];
        const mate = next && /^NEFT|^RTGS/i.test(next.reference) ? next : prev && /^NEFT|^RTGS/i.test(prev.reference) ? prev : undefined;
        if (mate) t.linkedTxnId = mate.id;
      }
    });
    const sum: ImportSummary = {
      total: p.txns.length, added: fresh.length, duplicates: dup, otherYear: other,
      warnings: p.warnings, opening: this.yearOpening(p), importId,
      fileSeen: fy.imports.some(i => !i.deleted && i.fileHash === fileHash), autoTagged,
    };
    if (fresh.length || !sum.fileSeen) {
      this.editFy(`Import statement ${p.periodFrom ?? ''} to ${p.periodTo ?? ''} (${fresh.length} new)`, d => {
        for (const t of fresh) this.upsert(d.bankTxns, t);
        this.upsert(d.imports, {
          id: importId, bankLedgerId, fileName, fileHash, periodFrom: p.periodFrom, periodTo: p.periodTo,
          openingBal: p.openingBalance, closingBal: p.closingBalance,
          totalDr: p.txns.reduce((s, t) => s + t.debit, 0), totalCr: p.txns.reduce((s, t) => s + t.credit, 0),
          newCount: fresh.length, dupCount: dup, skippedCount: other, by: this.user(), at: new Date().toISOString(),
          rev: 0, updatedAt: '', updatedBy: '',
        });
      });
    }
    return sum;
  }

  /** The bank balance on the first day of the open year, if this statement reaches back to it. */
  private yearOpening(p: ParsedStatement): number | undefined {
    const start = this.range().from;
    if (!(p.periodFrom && p.periodFrom <= start) && !(p.txns[0]?.date < start)) return undefined;
    const first = p.txns.find(t => fyLabelOf(t.date, this.cfg().fyStartMonth) === this.fyLabel());
    const opening = first ? first.balance - first.credit + first.debit : undefined;
    return Number.isFinite(opening) ? opening : undefined;
  }

  /** Tag one or more bank rows; remembers payer -> ledger/flat for next time. */
  tag(ids: string[], ledgerId: string, flatNo?: string, source: 'manual' | 'auto' = 'manual') {
    this.editFy(`Tag ${ids.length} line${ids.length > 1 ? 's' : ''}`, d => {
      for (const t of d.bankTxns) {
        if (!ids.includes(t.id)) continue;
        t.ledgerId = ledgerId; t.flatNo = flatNo; t.status = 'tagged'; t.tagSource = source; t.splits = undefined;
        this.stamp(t);
      }
    });
    if (source === 'manual') {
      const touched = this.fy()!.bankTxns.filter(t => ids.includes(t.id));
      this.editMaster('Learn payers', m => {
        const keys = new Set(touched.flatMap(t => payerKeys(t)));
        for (const key of keys) {
          const ex = m.payerMap.find(p => p.payerKey === key);
          const rec = ex ?? { id: 'p-' + hash(key), payerKey: key, ledgerId, flatNo, count: 0, lastUsed: '', rev: 0, updatedAt: '', updatedBy: '' };
          rec.ledgerId = ledgerId; rec.flatNo = flatNo; rec.count++; rec.lastUsed = new Date().toISOString(); rec.deleted = false;
          this.upsert(m.payerMap, rec);
        }
      });
    }
  }

  acceptSuggestions(ids: string[]) {
    this.editFy(`Accept ${ids.length} suggestions`, d => {
      for (const t of d.bankTxns) {
        if (!ids.includes(t.id) || !t.suggestedLedgerId) continue;
        t.ledgerId = t.suggestedLedgerId; t.flatNo = t.suggestedFlatNo; t.status = 'tagged'; t.tagSource = 'auto';
        this.stamp(t);
      }
    });
  }

  setNarration(id: string, text: string) {
    const cur = this.fy()!.bankTxns.find(x => x.id === id);
    if (!cur || cur.narration === text) return;
    this.editFy('Edit narration', d => { const t = d.bankTxns.find(x => x.id === id); if (t) { t.narration = text; this.stamp(t); } });
  }

  /** What a flat owed (negative: had paid in advance) at the start of the year, including older dated records. */
  flatOpening(flatNo: string): number {
    const o = this.openingOf('MAINT_RECV', flatNo);
    return (o ? o.debit - o.credit : 0) + this.datedDues().filter(d => d.flatNo === flatNo).reduce((s, d) => s + d.amount, 0);
  }
  /** Dues entered date-wise by earlier versions; they are replaced by one opening figure per flat. */
  datedDues() { return (this.fy()?.flatDues ?? []).filter(d => !d.deleted); }
  setFlatOpening(flatNo: string, amount: number) {
    for (const d of this.datedDues().filter(x => x.flatNo === flatNo)) this.editFy('Delete dated flat dues', fy => this.remove(fy.flatDues, d.id));
    this.setOpening('MAINT_RECV', flatNo, amount > 0 ? amount : 0, amount < 0 ? -amount : 0);
  }

  // ---------- receivable and payable bills ----------
  async saveInvoice(rec: Invoice, newFiles: PreparedFile[]): Promise<void> {
    if (await this.ver.outdated()) throw new Error('Update the app before saving');
    const uploaded = [];
    for (const f of newFiles) {   // attachments are uploaded straight to the server; this needs a connection
      const path = `attachments/inv-${rec.id}/${Date.now()}-${safeName(f.name)}`;
      await this.api.putBase64(path, f.b64);
      uploaded.push(toAttachment(f, path));
    }
    rec.attachments = [...rec.attachments, ...uploaded];
    this.editMaster(`Bill ${rec.vendor} ${rec.reference}`.trim(), m => { m.invoices ??= []; this.upsert(m.invoices, rec); });
  }
  removeInvoice(id: string) { this.editMaster('Delete bill', m => this.remove(m.invoices ?? [], id)); }
  attachmentBlob(path: string) { return this.api.getBlob(path); }

  /** One bank entry shared by several parties (e.g. one owner paying for two flats with a single transfer). */
  tagSplit(id: string, ledgerId: string, splits: Split[]) {
    this.editFy('Split payment', d => {
      const t = d.bankTxns.find(x => x.id === id);
      if (!t) return;
      t.ledgerId = ledgerId; t.flatNo = undefined; t.vendorId = undefined; t.splits = splits.filter(s => s.amount > 0);
      t.status = 'tagged'; t.tagSource = 'manual'; this.stamp(t);
    });
  }

  untag(id: string) {
    this.editFy('Clear tag', d => {
      const t = d.bankTxns.find(x => x.id === id);
      if (t) { t.status = 'untagged'; t.ledgerId = undefined; t.flatNo = undefined; t.vendorId = undefined; t.splits = undefined; this.stamp(t); }
    });
  }

  private openingId(ledgerId: string, flatNo?: string, vendorId?: string) { return `ob-${ledgerId}-${flatNo ?? (vendorId ? 'v-' + vendorId : '')}`; }
  setOpening(ledgerId: string, flatNo: string | undefined, debit: number, credit: number, vendorId?: string) {
    const id = this.openingId(ledgerId, flatNo, vendorId);
    this.editFy('Opening balance', d => {
      const ex = d.openingBalances.find(o => o.id === id);
      if (!debit && !credit) { if (ex) this.remove(d.openingBalances, id); return; }
      const rec: OpeningBal = ex ?? { id, ledgerId, flatNo, vendorId, debit: 0, credit: 0, rev: 0, updatedAt: '', updatedBy: '' };
      rec.debit = debit; rec.credit = credit; rec.deleted = false;
      this.upsert(d.openingBalances, rec);
    });
  }
  openingOf(ledgerId: string, flatNo?: string, vendorId?: string) {
    const id = this.openingId(ledgerId, flatNo, vendorId);
    return this.fy()?.openingBalances.find(o => !o.deleted && o.id === id);
  }

  generateDemands(uptoMonth: string): number {
    const flats = this.flatsList();
    let n = 0;
    this.editFy(`Maintenance demand till ${uptoMonth}`, d => {
      for (const month of this.months()) {
        if (month > uptoMonth) break;
        for (const f of flats) {
          const id = `d-${f.flatNo}-${month}`;
          if (d.demands.some(x => x.id === id)) continue;
          const rec: Demand = { id, flatNo: f.flatNo, month, amount: f.monthlyMaintenance, rev: 0, updatedAt: '', updatedBy: '' };
          this.upsert(d.demands, rec); n++;
        }
      }
    });
    return n;
  }

  /** Opens this year with the previous year's closing balances. */
  async carryForward(): Promise<number> {
    const sy = +this.fyLabel().slice(0, 4);
    const prev = `${sy - 1}-${String(sy % 100).padStart(2, '0')}`;
    const r = await this.api.getFile(`fy-${prev}.json`);
    if (!r) throw new Error(`No data found for ${prev}`);
    const cached = JSON.parse(r.text) as FyData;
    const lines = buildLines(this.master()!, cached, fyRange(prev, this.cfg().fyStartMonth).from);
    const rows = carryForwardLines(this.master()!, lines);
    if (!rows.length) throw new Error(`${prev} has no balances to carry forward; nothing was changed`);
    this.editFy(`Carry forward balances from ${prev}`, d => {
      for (const o of d.openingBalances) if (!o.deleted) this.remove(d.openingBalances, o.id);
      // the closing balances already include what the dated records stood for
      for (const due of d.flatDues) if (!due.deleted) this.remove(d.flatDues, due.id);
      for (const c of rows) {
        const id = this.openingId(c.ledgerId, c.flatNo, c.vendorId);
        const ex = d.openingBalances.find(o => o.id === id);
        this.upsert(d.openingBalances, { id, ledgerId: c.ledgerId, flatNo: c.flatNo, vendorId: c.vendorId, debit: c.debit, credit: c.credit, rev: ex?.rev ?? 0, updatedAt: '', updatedBy: '' });
      }
    });
    return rows.length;
  }

  newLedgerCode(prefix: string) { return `${prefix}_${Date.now().toString(36).toUpperCase()}`; }
  flatLedgerLines(flatNo: string) { return this.lines().filter(l => l.ledgerId === 'MAINT_RECV' && l.flatNo === flatNo); }
  saveFlat(f: Flat) { this.editMaster(`Flat ${f.flatNo}`, m => this.upsert(m.flats, f)); }
  saveLedger(l: Ledger) { this.editMaster(`Ledger ${l.name}`, m => this.upsert(m.ledgers, l)); }

  // ---------- sync ----------
  /** A change goes to the server straight away; it is kept only if the server accepts it. */
  private markDirty(t: Target, msg: string) {
    this.dirty[t] = true; this.edits[t]++; this.msgs.push(msg);
    this.setSync('saving', '');
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 0);   // lets edits made together go as one save
  }
  private setSync(s: SyncState, m: string) { this.sync.set(s); this.syncMsg.set(m); }

  /** Sends the current changes to the server. A call made while an upload is running waits for that upload. */
  flush(): Promise<void> {
    if (this.flushing) return this.flushing;
    if (this.perm() === 'read' || !this.ready() || !(this.dirty.master || this.dirty.fy)) return Promise.resolve();
    return this.flushing = this.upload().finally(() => { this.flushing = undefined; });
  }

  private async upload() {
    clearTimeout(this.timer);
    this.setSync('saving', '');
    const sent = this.msgs.length;
    const message = [...new Set(this.msgs)].slice(-3).join('; ') || 'Update';
    try {
      if (await this.ver.outdated()) throw new Error('Update the app before saving');   // an old copy must not write
      for (const t of ['master', 'fy'] as Target[]) {
        if (!this.dirty[t]) continue;
        const path = t === 'master' ? 'master.json' : `fy-${this.fyLabel()}.json`;
        for (let attempt = 0; ; attempt++) {
          const data = t === 'master' ? this.master()! : this.fy()!;
          const edit = this.edits[t];
          try {
            this.stored[t] = await this.api.putFile(path, JSON.stringify(data), this.stored[t], message);
            if (this.edits[t] === edit) this.dirty[t] = false;   // else changed during the upload: still unsaved
            if (t === 'master') this.saved.master = { data: data as Master, version: this.stored[t] };
            else this.saved.fy = { data: data as FyData, version: this.stored[t] };
            break;
          } catch (e) {
            if (!(e instanceof ConflictError) || attempt > 3) throw e;
            const r = await this.api.getFile(path, true);   // someone else pushed first: merge by record id and retry
            if (r) {
              const latest = t === 'master' ? this.master()! : this.fy()!;   // may have been edited while we were waiting
              const remote = JSON.parse(r.text);
              const merged = mergeDoc(latest as object, remote, this.saved[t]?.data as object | undefined);
              this.stored[t] = r.version;
              // the server's copy is now the common starting point, and the one to go back to
              if (t === 'master') this.saved.master = { data: remote as Master, version: r.version };
              else this.saved.fy = { data: remote as FyData, version: r.version };
              if (t === 'master') this.master.set(merged as Master); else this.fy.set(merged as FyData);
            } else this.stored[t] = undefined;
          }
        }
      }
      this.msgs.splice(0, sent);
      if (this.dirty.master || this.dirty.fy) {   // edited during the upload: save that too
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.flush(), 0);
      } else {
        this.setSync('synced', '');
        setTimeout(() => this.refresh(true), 0);   // read back what the server now holds
      }
    } catch (e) {
      const kept = e instanceof NetworkError ? await this.reachedServer() : false;
      if (kept) {
        this.msgs.splice(0, sent);
        this.dirty.master = this.dirty.fy = false;
        this.setSync('synced', '');
        setTimeout(() => this.refresh(true), 0);
      } else await this.discard(e, kept === undefined);
    }
  }

  /** After a dropped connection: true if the server holds what was being sent, undefined if it cannot be asked. */
  private async reachedServer(): Promise<boolean | undefined> {
    const changed = (['master', 'fy'] as Target[]).filter(t => this.dirty[t])
      .map(t => ({ path: t === 'master' ? 'master.json' : `fy-${this.fyLabel()}.json`, data: canon(t === 'master' ? this.master() : this.fy()) }));
    for (const wait of [1000, 3000, 6000]) {
      await new Promise(done => setTimeout(done, wait));
      try {
        for (const c of changed) {
          const r = await this.api.getFile(c.path, true);
          if (!r || canon(JSON.parse(r.text)) !== c.data) return false;
        }
        return true;
      } catch (e) { if (!(e instanceof NetworkError)) return undefined; }
    }
    return undefined;
  }

  /** The server did not take the change: go back to what it last confirmed, and say so. */
  private async discard(e: unknown, unsure = false) {
    clearTimeout(this.timer);
    this.failures++;
    this.dirty.master = this.dirty.fy = false;
    this.msgs = [];
    const { master: m, fy: f } = this.saved;
    if (m) { this.stored.master = m.version; this.master.set(m.data); }
    if (f) { this.stored.fy = f.version; this.fy.set(f.data); }
    const why = e instanceof Error ? e.message : 'Save failed';
    if (e instanceof NetworkError) this.goOffline(); else this.setSync('error', why);
    alert(unsure ? `${why}. Your last change may or may not have been saved. When the connection is back, check before entering it again.`
      : `Not saved: ${why}. Your last change was not kept; please make it again.`);
  }

  private goOffline() { this.offline.set(true); this.setSync('offline', OFFLINE_MSG); }

  /** The Retry button, and the device coming back online. */
  async retry() {
    if (this.ready()) return this.refresh(true, false);
    try { await this.api.me(); this.offline.set(false); }
    catch (e) { if (!(e instanceof NetworkError)) this.offline.set(false); }   // any answer means the server is there
  }

  /** Brings in what is on the server now. `force` reads the data even when the version has not moved. */
  async refresh(force = false, quiet = true) {
    if (!this.user() || !this.ready() || this.flushing || this.dirty.master || this.dirty.fy) return;
    const label = this.fyLabel(), before = this.edits.master + this.edits.fy;
    try {
      const versions = await this.api.versions();
      await this.loadYears(quiet);
      const read = async (t: Target, name: string) =>
        force || String(versions[name]) !== this.stored[t] ? await this.api.getFile(name, quiet) : null;
      const m = await read('master', 'master.json'), f = await read('fy', `fy-${label}.json`);
      // something was edited or the year changed while waiting: leave the screen alone
      if (label !== this.fyLabel() || before !== this.edits.master + this.edits.fy || !this.user()) return;
      if (m) { const data = JSON.parse(m.text) as Master; data.invoices ??= []; this.stored.master = m.version; this.master.set(data); this.saved.master = { data, version: m.version }; }
      if (f) { const data = JSON.parse(f.text) as FyData; data.flatDues ??= []; this.stored.fy = f.version; this.fy.set(data); this.saved.fy = { data, version: f.version }; }
      this.offline.set(false);
      this.setSync('synced', '');
    } catch (e) {
      if (e instanceof NetworkError) this.goOffline();
      else this.setSync('error', e instanceof Error ? e.message : 'Sync failed');
    }
  }

}
