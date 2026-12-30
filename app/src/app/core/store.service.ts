import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { ConfigService } from './config.service';
import { AuthError, ConflictError, GithubService, NetworkError } from './github.service';
import { BankTxn, Demand, Flat, FyData, Invoice, Ledger, Master, OpeningBal, Rec } from './models';
import { mergeDoc } from './merge';
import { newFy, newMaster } from './seed';
import { buildLines, carryForwardLines } from './ledger-engine';
import { ParsedStatement } from './statement-parser';
import { payerKeys, suggest } from './tagging';
import { VersionService } from './version.service';
import { fyLabelOf, fyMonths, fyRange, hash, txnFingerprint, uuid } from './utils';
import { PreparedFile, safeName, toAttachment } from './attach';
import { SealedToken, kvDel, kvGet, kvSet, openToken, sealToken } from './vault';

type SyncState = 'synced' | 'pending' | 'saving' | 'offline' | 'error';
type Target = 'master' | 'fy';
interface CacheEntry<T> { data: T; sha?: string; dirty: boolean; }

export interface ImportSummary {
  total: number; added: number; duplicates: number; otherYear: number; warnings: string[];
  opening?: number; importId?: string; fileSeen: boolean; autoTagged: number;
}

@Injectable({ providedIn: 'root' })
export class Store {
  private cfgSvc = inject(ConfigService);
  private gh = inject(GithubService);
  private ver = inject(VersionService);

  readonly master = signal<Master | null>(null);
  readonly fy = signal<FyData | null>(null);
  readonly user = signal('');
  readonly perm = signal<'admin' | 'write' | 'read'>('read');
  readonly fyLabel = signal('');
  readonly sync = signal<SyncState>('synced');
  readonly syncMsg = signal('');
  readonly needsInit = signal(false);

  readonly canEdit = computed(() => this.perm() !== 'read');
  readonly ready = computed(() => !!this.master() && !!this.fy());
  readonly cfg = () => this.cfgSvc.cfg;
  readonly range = computed(() => fyRange(this.fyLabel() || fyLabelOf(new Date().toISOString().slice(0, 10), this.cfg().fyStartMonth), this.cfg().fyStartMonth));
  readonly months = computed(() => fyMonths(this.fyLabel(), this.cfg().fyStartMonth));
  readonly lines = computed(() => {
    const m = this.master(), f = this.fy();
    return m && f ? buildLines(m, f, this.range().from) : [];
  });
  readonly invoices = computed(() => (this.master()?.invoices ?? []).filter(i => !i.deleted)
    .sort((a, b) => a.date.localeCompare(b.date)));
  readonly ledgerMap = computed(() => new Map((this.master()?.ledgers ?? []).map(l => [l.id, l])));
  readonly flatsList = computed(() => (this.master()?.flats ?? []).filter(f => !f.deleted && f.active)
    .sort((a, b) => a.flatNo.localeCompare(b.flatNo, undefined, { numeric: true })));

  private shas: Partial<Record<Target, string>> = {};
  private dirty: Record<Target, boolean> = { master: false, fy: false };
  private msgs: string[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private flushing: Promise<void> | undefined;
  private edits: Record<Target, number> = { master: 0, fy: 0 };   // bumped on every local change
  private pinSealed: SealedToken | undefined;

  constructor() {
    addEventListener('online', () => this.flush());
    effect(() => {
      const s = this.master()?.settings;
      if (s?.['appTitle'] && s['tenantName']) this.cfgSvc.setNames(String(s['appTitle']), String(s['tenantName']));
    });
  }

  ledgerName = (id?: string) => (id ? this.ledgerMap().get(id)?.name ?? id : '');

  // ---------- login ----------
  async sealedUser(): Promise<string | undefined> {
    this.pinSealed = await kvGet<SealedToken>(`tok:${this.cfg().repo}`);
    return this.pinSealed?.user;
  }

  async loginWithToken(username: string, token: string, pin: string, fy: string) {
    const token0 = token.trim();
    this.gh.repo = this.cfg().repo; this.gh.branch = this.cfg().branch; this.gh.token = token0;
    const me = await this.gh.whoAmI();
    if (me.toLowerCase() !== username.trim().toLowerCase()) throw new AuthError(`This token belongs to "${me}", not "${username}"`);
    const perm = await this.gh.access();
    if (pin) await kvSet(`tok:${this.cfg().repo}`, await sealToken(me, token0, pin));
    await this.start(me, perm, fy);
  }

  async loginWithPin(pin: string, fy: string) {
    const sealed = this.pinSealed ?? await kvGet<SealedToken>(`tok:${this.cfg().repo}`);
    if (!sealed) throw new Error('No saved login on this device');
    const token = await openToken(sealed, pin);
    this.gh.repo = this.cfg().repo; this.gh.branch = this.cfg().branch; this.gh.token = token;
    let perm = (await kvGet<'admin' | 'write' | 'read'>(`perm:${this.cfg().repo}:${sealed.user}`)) ?? 'read';
    try { perm = await this.gh.access(); await kvSet(`perm:${this.cfg().repo}:${sealed.user}`, perm); }
    catch (e) { if (!(e instanceof NetworkError)) throw e; }
    await this.start(sealed.user, perm, fy);
  }

  async forgetDevice() { await kvDel(`tok:${this.cfg().repo}`); this.pinSealed = undefined; }

  private async start(user: string, perm: 'admin' | 'write' | 'read', fy: string) {
    this.user.set(user); this.perm.set(perm);
    await kvSet('prefs', { user, fy });
    await this.loadYear(fy);
  }

  async loadYear(fy: string) {
    await this.flush();
    this.fyLabel.set(fy);
    this.fy.set(null);
    const repo = this.cfg().repo;
    const cm = await kvGet<CacheEntry<Master>>(`cache:${repo}:master`);
    const cf = await kvGet<CacheEntry<FyData>>(`cache:${repo}:fy:${fy}`);
    let online = true;
    const pull = async <T extends object>(t: Target, path: string, cache?: CacheEntry<T>): Promise<T | null> => {
      this.dirty[t] = cache?.dirty ?? false; this.shas[t] = cache?.sha;
      if (!online) return cache?.data ?? null;
      try {
        const r = await this.gh.getFile(path);
        if (!r) { if (cache) this.dirty[t] = true; return cache?.data ?? null; }   // repo lost the file: push our copy again
        const remote = JSON.parse(r.text) as T;
        this.shas[t] = r.sha;
        if (cache?.dirty) return mergeDoc(cache.data, remote);
        this.dirty[t] = false;
        return remote;
      } catch (e) {
        if (e instanceof NetworkError && cache) { online = false; return cache.data; }
        throw e;
      }
    };
    const master = await pull<Master>('master', 'master.json', cm);
    const fyData = await pull<FyData>('fy', `fy-${fy}.json`, cf);
    if (!online) this.setSync('offline', 'Offline - showing saved data');
    if (!master) { this.needsInit.set(true); this.master.set(null); return; }
    this.needsInit.set(false);
    master.invoices ??= [];
    this.master.set(master);
    if (fyData) {   // older files had only the bank text in `narration`
      for (const t of fyData.bankTxns) if (t.reference === undefined) t.reference = t.narration;
      fyData.flatDues ??= [];
      this.fy.set(fyData);
    } else { this.fy.set(newFy(fy)); if (this.canEdit()) this.markDirty('fy', `Start financial year ${fy}`); }
    await this.persist();
    if (this.dirty.master || this.dirty.fy) this.flush();
    else if (online) this.setSync('synced', '');
  }

  async initBooks(bankName: string, accountNo: string, ifsc: string) {
    this.master.set(newMaster(bankName, accountNo, ifsc, await this.seedFlats()));
    this.needsInit.set(false);
    if (!this.fy()) this.fy.set(newFy(this.fyLabel()));
    this.markDirty('master', 'Initialise books');
    this.markDirty('fy', `Start financial year ${this.fyLabel()}`);
  }

  /** Flats listed in public/flats.txt (flatNo,owner,monthly rupees) are created with the books. */
  private async seedFlats(): Promise<Flat[]> {
    try {
      const res = await fetch('flats.txt', { cache: 'no-cache' });
      if (!res.ok) return [];
      return (await res.text()).split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#')).map(l => {
        const [no, owner, amt] = l.split(',').map(x => x.trim());
        return this.stamp({
          id: 'flat-' + no.toUpperCase(), flatNo: no.toUpperCase(), ownerName: owner || '', active: true,
          monthlyMaintenance: Math.round(Number(amt || this.cfg().defaultMaintenance) * 100), rev: 0, updatedAt: '', updatedBy: '',
        } as Flat);
      });
    } catch { return []; }
  }

  async logout() {
    await this.flush();
    this.gh.token = '';
    this.master.set(null); this.fy.set(null); this.user.set('');
  }

  async listYears(): Promise<string[]> {
    const cur = fyLabelOf(new Date().toISOString().slice(0, 10), this.cfg().fyStartMonth);
    const set = new Set<string>([cur, this.fyLabel()].filter(Boolean));
    try { for (const n of await this.gh.listDir()) { const m = /^fy-(\d{4}-\d{2})\.json$/.exec(n); if (m) set.add(m[1]); } } catch { /* offline */ }
    return [...set].sort().reverse();
  }

  // ---------- mutations ----------
  stamp<T extends Rec>(r: T): T { r.rev = (r.rev ?? 0) + 1; r.updatedAt = new Date().toISOString(); r.updatedBy = this.user(); return r; }

  editFy(msg: string, fn: (d: FyData) => void) {
    if (!this.canEdit()) return;
    const d = structuredClone(this.fy()!); fn(d); this.fy.set(d); this.markDirty('fy', msg);
  }
  editMaster(msg: string, fn: (m: Master) => void) {
    if (!this.canEdit()) return;
    const m = structuredClone(this.master()!); fn(m); this.master.set(m); this.markDirty('master', msg);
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
    const seen = new Set(fy.bankTxns.map(t => t.fp));
    const importId = uuid();
    const fresh: BankTxn[] = [];
    let dup = 0, other = 0;
    for (const t of p.txns) {
      if (fyLabelOf(t.date, sm) !== label) { other++; continue; }
      const fp = txnFingerprint(t);
      if (seen.has(fp)) { dup++; continue; }
      seen.add(fp);
      const bt: BankTxn = {
        id: uuid(), fp, importId, date: t.date, chqNo: t.chqNo, reference: t.narration, narration: t.narration, cod: t.cod,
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
      if (autoTag && s && s.confidence >= 0.9 && (!master.ledgers.find(l => l.id === s.ledgerId)?.isFlatLedger || s.flatNo || s.noFlatOk)) {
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
      warnings: p.warnings, opening: p.openingBalance, importId,
      fileSeen: fy.imports.some(i => !i.deleted && i.fileHash === fileHash), autoTagged,
    };
    if (fresh.length || !sum.fileSeen) {
      this.editFy(`Import statement ${p.periodFrom ?? ''} to ${p.periodTo ?? ''} (${fresh.length} new)`, d => {
        for (const t of fresh) this.upsert(d.bankTxns, t);
        this.upsert(d.imports, {
          id: importId, fileName, fileHash, periodFrom: p.periodFrom, periodTo: p.periodTo,
          openingBal: p.openingBalance, closingBal: p.closingBalance,
          totalDr: p.txns.reduce((s, t) => s + t.debit, 0), totalCr: p.txns.reduce((s, t) => s + t.credit, 0),
          newCount: fresh.length, dupCount: dup, skippedCount: other, by: this.user(), at: new Date().toISOString(),
          rev: 0, updatedAt: '', updatedBy: '',
        });
      });
    }
    return sum;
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

  // ---------- pending invoices (memo list, not posted to the books) ----------
  async saveInvoice(rec: Invoice, newFiles: PreparedFile[]): Promise<void> {
    if (await this.ver.outdated()) throw new Error('Update the app before saving');
    const uploaded = [];
    for (const f of newFiles) {   // attachments are uploaded straight to the repo; this needs a connection
      const path = `attachments/inv-${rec.id}/${Date.now()}-${safeName(f.name)}`;
      await this.gh.putBase64(path, f.b64, undefined, `Attach ${f.name} to invoice ${rec.reference || rec.vendor} [${this.user()}]`);
      uploaded.push(toAttachment(f, path));
    }
    rec.attachments = [...rec.attachments, ...uploaded];
    this.editMaster(`Invoice ${rec.vendor} ${rec.reference}`.trim(), m => { m.invoices ??= []; this.upsert(m.invoices, rec); });
  }
  removeInvoice(id: string) { this.editMaster('Delete invoice', m => this.remove(m.invoices ?? [], id)); }
  async removeAttachment(inv: Invoice, path: string) {
    this.editMaster('Remove attachment', m => { const i = m.invoices?.find(x => x.id === inv.id); if (i) { i.attachments = i.attachments.filter(a => a.path !== path); this.stamp(i); } });
    try { await this.gh.deleteFile(path, `Remove attachment [${this.user()}]`); } catch { /* file stays in the repo; harmless */ }
  }
  attachmentBlob(path: string) { return this.gh.getBlob(path); }
  markInvoicePaid(id: string, date: string, note: string, txnId?: string) {
    this.editMaster('Invoice paid', m => { const i = m.invoices?.find(x => x.id === id); if (i) { i.status = 'paid'; i.paidDate = date; i.paidNote = note; i.paidTxnId = txnId; this.stamp(i); } });
  }
  reopenInvoice(id: string) {
    this.editMaster('Invoice reopened', m => { const i = m.invoices?.find(x => x.id === id); if (i) { i.status = 'pending'; i.paidDate = undefined; i.paidNote = undefined; i.paidTxnId = undefined; this.stamp(i); } });
  }

  /** One bank entry shared by several flats (e.g. one owner paying for two flats with a single transfer). */
  tagSplit(id: string, ledgerId: string, splits: { flatNo: string; amount: number }[]) {
    this.editFy('Split payment across flats', d => {
      const t = d.bankTxns.find(x => x.id === id);
      if (!t) return;
      t.ledgerId = ledgerId; t.flatNo = undefined; t.splits = splits.filter(s => s.amount > 0);
      t.status = 'tagged'; t.tagSource = 'manual'; this.stamp(t);
    });
  }

  untag(id: string) {
    this.editFy('Clear tag', d => {
      const t = d.bankTxns.find(x => x.id === id);
      if (t) { t.status = 'untagged'; t.ledgerId = undefined; t.flatNo = undefined; t.splits = undefined; this.stamp(t); }
    });
  }

  setOpening(ledgerId: string, flatNo: string | undefined, debit: number, credit: number) {
    const id = `ob-${ledgerId}-${flatNo ?? ''}`;
    this.editFy('Opening balance', d => {
      const ex = d.openingBalances.find(o => o.id === id);
      if (!debit && !credit) { if (ex) this.remove(d.openingBalances, id); return; }
      const rec: OpeningBal = ex ?? { id, ledgerId, flatNo, debit: 0, credit: 0, rev: 0, updatedAt: '', updatedBy: '' };
      rec.debit = debit; rec.credit = credit; rec.deleted = false;
      this.upsert(d.openingBalances, rec);
    });
  }
  openingOf(ledgerId: string, flatNo?: string) {
    return this.fy()?.openingBalances.find(o => !o.deleted && o.id === `ob-${ledgerId}-${flatNo ?? ''}`);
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
    const r = await this.gh.getFile(`fy-${prev}.json`);
    const cached = r ? JSON.parse(r.text) as FyData : (await kvGet<CacheEntry<FyData>>(`cache:${this.cfg().repo}:fy:${prev}`))?.data;
    if (!cached) throw new Error(`No data found for ${prev}`);
    const lines = buildLines(this.master()!, cached, fyRange(prev, this.cfg().fyStartMonth).from);
    const rows = carryForwardLines(this.master()!, lines);
    this.editFy(`Carry forward balances from ${prev}`, d => {
      for (const o of d.openingBalances) if (!o.deleted) this.remove(d.openingBalances, o.id);
      for (const c of rows) {
        const id = `ob-${c.ledgerId}-${c.flatNo ?? ''}`;
        const ex = d.openingBalances.find(o => o.id === id);
        this.upsert(d.openingBalances, { id, ledgerId: c.ledgerId, flatNo: c.flatNo, debit: c.debit, credit: c.credit, rev: ex?.rev ?? 0, updatedAt: '', updatedBy: '' });
      }
    });
    return rows.length;
  }

  newLedgerCode(prefix: string) { return `${prefix}_${Date.now().toString(36).toUpperCase()}`; }
  flatLedgerLines(flatNo: string) { return this.lines().filter(l => l.ledgerId === 'MAINT_RECV' && l.flatNo === flatNo); }
  saveFlat(f: Flat) { this.editMaster(`Flat ${f.flatNo}`, m => this.upsert(m.flats, f)); }
  saveLedger(l: Ledger) { this.editMaster(`Ledger ${l.name}`, m => this.upsert(m.ledgers, l)); }

  // ---------- sync ----------
  private markDirty(t: Target, msg: string) {
    this.dirty[t] = true; this.edits[t]++; this.msgs.push(msg);
    this.setSync('pending', '');
    this.persist();
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 1500);
  }
  private setSync(s: SyncState, m: string) { this.sync.set(s); this.syncMsg.set(m); }

  private async persist() {
    const repo = this.cfg().repo;
    if (this.master()) await kvSet(`cache:${repo}:master`, { data: this.master(), sha: this.shas.master, dirty: this.dirty.master });
    if (this.fy()) await kvSet(`cache:${repo}:fy:${this.fyLabel()}`, { data: this.fy(), sha: this.shas.fy, dirty: this.dirty.fy });
  }

  /** Uploads unsaved changes. A call made while an upload is running waits for that upload. */
  flush(): Promise<void> {
    if (this.flushing) return this.flushing;
    if (!this.canEdit() || !this.ready() || !(this.dirty.master || this.dirty.fy)) return Promise.resolve();
    return this.flushing = this.upload().finally(() => { this.flushing = undefined; });
  }

  private async upload() {
    clearTimeout(this.timer);
    if (await this.ver.outdated()) return;   // an old copy must not write; the changes stay on this device
    this.setSync('saving', '');
    const sent = this.msgs.length;
    const message = [...new Set(this.msgs)].slice(-3).join('; ') || 'Update';
    try {
      for (const t of ['master', 'fy'] as Target[]) {
        if (!this.dirty[t]) continue;
        const path = t === 'master' ? 'master.json' : `fy-${this.fyLabel()}.json`;
        for (let attempt = 0; ; attempt++) {
          const data = t === 'master' ? this.master()! : this.fy()!;
          const edit = this.edits[t];
          try {
            this.shas[t] = await this.gh.putFile(path, JSON.stringify(data, null, 1), this.shas[t], `${message} [${this.user()}]`);
            if (this.edits[t] === edit) this.dirty[t] = false;   // else changed during the upload: still unsaved
            break;
          } catch (e) {
            if (!(e instanceof ConflictError) || attempt > 3) throw e;
            const r = await this.gh.getFile(path);   // someone else pushed first: merge by record id and retry
            if (r) {
              const latest = t === 'master' ? this.master()! : this.fy()!;   // may have been edited while we were waiting
              const merged = mergeDoc(latest, JSON.parse(r.text));
              this.shas[t] = r.sha;
              if (t === 'master') this.master.set(merged as Master); else this.fy.set(merged as FyData);
            } else this.shas[t] = undefined;
          }
        }
      }
      this.msgs.splice(0, sent);
      await this.persist();
      if (this.dirty.master || this.dirty.fy) {   // edited during the upload: save again shortly
        this.setSync('pending', '');
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.flush(), 1500);
      } else this.setSync('synced', '');
    } catch (e) {
      await this.persist();
      if (e instanceof NetworkError) this.setSync('offline', 'Offline - changes will sync later');
      else this.setSync('error', e instanceof Error ? e.message : 'Sync failed');
    }
  }

  async syncNow() {
    if (this.dirty.master || this.dirty.fy) { await this.flush(); return; }
    this.setSync('saving', '');
    try { await this.loadYear(this.fyLabel()); } catch (e) {
      this.setSync(e instanceof NetworkError ? 'offline' : 'error', e instanceof Error ? e.message : 'Sync failed');
    }
  }
}
