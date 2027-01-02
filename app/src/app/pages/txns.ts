import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AppBar, Sheet } from '../ui';
import { Store } from '../core/store.service';
import { payerKeys, payerLabel, payerName } from '../core/tagging';
import { dispDate, downloadCsv, money, monthName, periodText, monthEnd } from '../core/utils';
import { BankTxn, Split } from '../core/models';
import { ShareButtons } from '../core/share-buttons';
import { PartySelect, PartySplit, splitOk, SplitRow, toRows, toSplits } from '../core/party-select';
import { balance, needsParty, offersKey, mayParty } from '../core/parties';

interface Row {
  kind: 'bank' | 'manual'; id: string; date: string; text: string; amount: number;
  ledgerId?: string; flatNo?: string; isFlat?: boolean; tagged: boolean; sugg?: BankTxn; chq?: string; ref?: string; auto?: boolean; noFlat?: boolean; noParty?: boolean;
}

@Component({
  selector: 'app-txns',
  imports: [AppBar, Sheet, FormsModule, RouterLink, PartySelect, PartySplit, ShareButtons],
  template: `
    <app-bar title="Entries">
      <button type="button" class="round-btn" (click)="download()" aria-label="Download CSV" title="Download the entries shown"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 11l5 5 5-5M5 20h14"/></svg></button>
      <app-share [csv]="shareRows" [heading]="'Entries'" [period]="period()" />
      @if (store.canEdit()) { <a class="round-btn" routerLink="/entry" aria-label="Add"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></a> }
    </app-bar>
    <div class="page">
      <div class="seg">
        @for (f of filters; track f.k) { <button [class.on]="filter()===f.k" (click)="filter.set(f.k)">{{ f.l }}@if (f.k==='untagged' && untaggedCount()) { ({{ untaggedCount() }}) }</button> }
      </div>
      <div class="row-btns searchbox">
        <input class="in" style="flex:1;min-width:0" placeholder="Search reference, narration, flat, amount" [ngModel]="q()" (ngModelChange)="q.set($event)">
        <select class="in" style="width:90px" [ngModel]="source()" (ngModelChange)="source.set($event)" aria-label="Entry type">
          @for (s of sources; track s.k) { <option [value]="s.k">{{ s.l }}</option> }
        </select>
        <select class="in" style="width:112px" [ngModel]="month()" (ngModelChange)="month.set($event)">
          <option value="">All months</option>
          @for (m of store.months(); track m) { <option [value]="m">{{ mn(m) }}</option> }
        </select>
      </div>
      @if (filter()==='untagged' && store.canEdit() && confident().length) {
        <button class="btn block" style="margin-bottom:12px" (click)="acceptAll()">Accept {{ confident().length }} high-confidence suggestions</button>
      }
      @if (!rows().length) { <div class="empty">Nothing here yet.<br>Upload a bank statement or add an entry.</div> }
      <div class="list only-m">
        @for (r of rows(); track r.id) {
          <div class="item" (click)="open(r)">
            <span class="dot" [class.ok]="r.tagged"></span>
            <div class="main">
              <div class="t">{{ r.text }}</div>
              <div class="s">{{ dd(r.date) }}@if (r.chq) { · Chq {{ r.chq }} }
                @if (r.tagged) { · {{ store.ledgerName(r.ledgerId) }}@if (r.flatNo) { · {{ r.isFlat ? 'Flat ' : '' }}{{ r.flatNo }} }@if (r.auto) { · <i>auto</i> }@if (r.noFlat) { · <b class="out">flat not set</b> }@if (r.noParty) { · <b class="out">party not set</b> } }
                @else if (r.sugg?.suggestedLedgerId) { · <i class="out">Suggest: {{ store.ledgerName(r.sugg!.suggestedLedgerId) }}@if (r.sugg!.suggestedFlatNo) { · {{ r.sugg!.suggestedFlatNo }} }</i> }
              </div>
            </div>
            <div class="amt" [class.in]="r.amount>0" [class.out]="r.amount<0">{{ r.amount>0?'+':'−' }}{{ fmt(abs(r.amount)) }}</div>
          </div>
        }
      </div>
      <div class="only-d" style="overflow-x:auto">
        <table class="tbl">
          <thead><tr><th>Date</th><th>Reference</th><th>Narration</th><th>Account head</th><th>Party</th><th class="num">Debit</th><th class="num">Credit</th></tr></thead>
          <tbody>
            @for (r of rows(); track r.id) {
              <tr class="click" [class.sel]="picked()===r.id" (click)="picked.set(r.id)">
                <td style="white-space:nowrap">{{ dd(r.date) }}</td>
                <td class="dim" style="word-break:break-word;max-width:260px">{{ r.ref }}@if (r.chq) { <br>Chq {{ r.chq }} }</td>
                <td style="max-width:240px">{{ r.text }}</td>
                <td class="acct" title="Open to tag or edit" (click)="$event.stopPropagation(); picked.set(r.id); open(r)">@if (r.tagged) { {{ store.ledgerName(r.ledgerId) }}@if (r.noFlat) { <b class="out"> · flat not set</b> }@if (r.noParty) { <b class="out"> · party not set</b> } } @else if (r.sugg?.suggestedLedgerId) { <i class="out">Suggest: {{ store.ledgerName(r.sugg!.suggestedLedgerId) }}</i> } @else { <span class="out">Untagged</span> }</td>
                <td>{{ r.tagged ? r.flatNo : r.sugg?.suggestedFlatNo }}</td>
                <td class="num">{{ r.amount<0 ? fmt(abs(r.amount)) : '' }}</td>
                <td class="num">{{ r.amount>0 ? fmt(r.amount) : '' }}</td>
              </tr>
            }
          </tbody>
          <tfoot><tr style="background:var(--bg)"><td colspan="5"><b>Totals ({{ rows().length }} entries)</b></td><td class="num"><b>{{ fmt(totalOut()) }}</b></td><td class="num"><b>{{ fmt(totalIn()) }}</b></td></tr></tfoot>
        </table>
      </div>
      <p class="muted" style="text-align:center">{{ rows().length }} entries · in {{ fmt(totalIn()) }} · out {{ fmt(totalOut()) }}</p>
    </div>

    @if (sel(); as t) {
      <app-sheet (closed)="sel.set(null)">
        <div style="margin-bottom:12px;font-size:13px">
          @let who = nameOf(t);
          <div style="display:flex;gap:8px;align-items:center">
            <button type="button" class="btn ghost" style="flex:none;width:46px;padding:0;margin-top:4px" [disabled]="!who" (click)="find.set(who)"
              [attr.aria-label]="who ? 'Search for ' + who : 'No name in this reference'" [title]="who ? 'Search for ' + who : 'No name in this reference'">
              <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7"/></svg>
            </button>
            <input class="in" style="flex:1;min-width:0" placeholder="Search other entries: name, reference or flat" [ngModel]="find()" (ngModelChange)="find.set($event)">
          </div>
          @let past = found(t);
          @if (find().trim().length > 1) { <div class="muted" style="margin-top:6px">{{ past.length }} found in {{ store.fyLabel() }}@if (older(); as o) { and {{ o.fy }} }</div> }
          <div style="max-height:180px;overflow:auto">
            @for (p of past; track $index) {
              <div style="display:flex;gap:8px;padding:4px 0;border-bottom:1px solid var(--bg)">
                <span style="white-space:nowrap">{{ dd(p.date) }}</span>
                <span style="flex:1;min-width:0;word-break:break-all">{{ p.reference }}<br>@if (p.splits?.length) { Split: {{ splitWho(p) }} } @else if (p.flatNo) { Flat <b>{{ p.flatNo }}</b> } @else if (p.ledgerId) { {{ store.ledgerName(p.ledgerId) }} } @else { <span class="out">Untagged</span> }</span>
                <span style="white-space:nowrap">{{ p.credit ? '+' + fmt(p.credit) : '−' + fmt(p.debit) }}</span>
              </div>
            }
          </div>
          @if (remembered(t); as m) { <div class="muted" style="margin-top:4px">Last saved for this payer: {{ m.flatNo ? 'Flat ' + m.flatNo : store.ledgerName(m.ledgerId) }}</div> }
        </div>
        <hr style="border:0;border-top:2px solid #cbd5d1;margin:0 0 12px">
        <div class="muted" style="font-size:12px">Reference (bank)</div>
        <h2 style="font-size:15px;word-break:break-all;margin-bottom:6px">{{ t.reference }}</h2>
        <p class="muted" style="margin:2px 0 12px">{{ dd(t.date) }}@if (t.chqNo) { · Chq {{ t.chqNo }} } · {{ t.cod }} ·
          <b [class.in]="t.credit>0" [class.out]="t.debit>0">{{ t.credit ? '+' + fmt(t.credit) : '−' + fmt(t.debit) }}</b></p>
        @if (t.status==='untagged' && t.suggestedLedgerId && store.canEdit() && !needsWho(t.suggestedLedgerId, t.suggestedFlatNo)) {
          <div class="banner ok">
            Suggested: <b>{{ store.ledgerName(t.suggestedLedgerId) }}</b>@if (t.suggestedFlatNo) { · Flat <b>{{ t.suggestedFlatNo }}</b> }
            <br><small>{{ t.reason }} · {{ ((t.confidence||0)*100).toFixed(0) }}%</small>
            <div style="margin-top:8px"><button class="btn small" (click)="useSuggestion(t)">Use suggestion</button></div>
          </div>
        }
        @if (store.canEdit()) {
          <label class="f">Narration
            <input [ngModel]="narr()" (ngModelChange)="narr.set($event)" placeholder="Add details, e.g. Flat 5A maintenance April">
          </label>
          <label class="f">Account head
            <select [ngModel]="ledger()" (ngModelChange)="setLedger($event)">
              <option value="">Select…</option>
              @for (g of groups(t); track g.label) {
                <optgroup [label]="g.label">@for (l of g.items; track l.id) { <option [value]="l.id">{{ l.name }}</option> }</optgroup>
              }
            </select>
          </label>
          @if (takesParty()) {
            @if (splitMode()) {
              <app-party-split [(rows)]="splits" [total]="t.credit || t.debit" [account]="ledger()" (single)="splitMode.set(false)" />
            } @else {
              <app-party-select [value]="party()" label="Party" [account]="ledger()" (picked)="party.set($event)" />
              @if (partyNote(t); as note) { <div class="muted" style="margin:-6px 0 10px">{{ note }}</div> }
              <button class="btn small ghost" style="margin-bottom:12px" (click)="startSplit(t)">Split between several parties</button>
            }
          } @else if (optionalParty()) {
            <app-party-select [value]="party()" label="Party (optional)" none="No party" [account]="ledger()" (picked)="party.set($event)" />
          }
          @if (similar(t).length && !splitMode()) {
            <label style="display:flex;gap:8px;align-items:center;margin-bottom:12px">
              <input type="checkbox" role="switch" [ngModel]="applyAll()" (ngModelChange)="applyAll.set($event)"> Apply to {{ similar(t).length }} similar untagged entries
            </label>
          }
          <div class="row-btns">
            <button class="btn" style="flex:1" [disabled]="!canSave(t)" (click)="save(t)">Save</button>
            <button class="btn ghost" (click)="saveNarration(t)">Save narration only</button>
            @if (t.status==='tagged') { <button class="btn ghost" (click)="clear(t)">Clear tag</button> }
          </div>
        } @else {
          <p>{{ t.status==='tagged' ? store.ledgerName(t.ledgerId) : 'Not tagged' }}@if (store.vendorName(t.vendorId)) { · {{ store.vendorName(t.vendorId) }} }</p>
        }
        @if (t.linkedTxnId) { <p class="muted" style="margin-top:10px">Bank charge linked to the adjacent NEFT transfer.</p> }
      </app-sheet>
    }
  `,
})
export class Txns {
  shareRows = () => this.download();
  store = inject(Store);
  private router = inject(Router);
  filters = [{ k: 'all', l: 'All' }, { k: 'untagged', l: 'To tag' }, { k: 'tagged', l: 'Tagged' }];
  sources = [{ k: 'all', l: 'All' }, { k: 'bank', l: 'Bank' }, { k: 'manual', l: 'Manual' }];
  source = signal('all');
  filter = signal('all'); q = signal(''); month = signal('');
  picked = signal('');   // row highlighted in the table
  splitMode = signal(false); splits = signal<SplitRow[]>([]);
  nameOf = payerName;
  /** The party chosen in the popup: "v:id" or "f:flatNo". */
  party = signal('');
  private account = computed(() => this.store.ledgerMap().get(this.ledger()));
  takesParty = computed(() => needsParty(this.account()));
  optionalParty = computed(() => mayParty(this.account()));
  private vendorOf = (key: string) => key.startsWith('v:') ? key.slice(2) : '';
  private flatOf = (key: string) => key.startsWith('f:') ? key.slice(2) : undefined;
  /** An account that cannot be used without saying which party. */
  needsWho(ledgerId: string, flatNo?: string) { const l = this.store.ledgerMap().get(ledgerId); return !!l?.party || (!!l?.isFlatLedger && !flatNo); }
  /** Changing the account drops a party that the new one does not offer. */
  setLedger(id: string) {
    this.ledger.set(id);
    const l = this.store.ledgerMap().get(id);
    if (!needsParty(l) && !mayParty(l)) return;
    const vendors = this.store.vendors(), drop = (key: string) => !!key && !offersKey(l, key, vendors);
    if (drop(this.party())) this.party.set('');
    this.splits.update(rows => rows.map(r => drop(r.key) ? { ...r, key: '' } : r));
  }
  /** What stands between this party and us in this account. */
  partyNote(t: BankTxn) {
    const side = this.account()?.party, key = this.party(), lines = this.store.partyLines();
    if (!side || !key) return '';
    const due = balance(lines, side, key).balance;
    if (due > 0) return `${side === 'payable' ? 'Still to pay' : 'Still to receive'}: ₹${money(due)}`;
    return due < 0 ? `${side === 'payable' ? 'Paid' : 'Received'} in advance: ₹${money(-due)}` : 'Nothing outstanding';
  }
  /** What the popup showed when it opened, to tell what was changed in it. */
  private opened = { narr: '', vendor: '', ledger: '', party: '', tag: '' };
  private tagOf(t: BankTxn) { return JSON.stringify([t.status, t.ledgerId, t.flatNo, t.vendorId, t.splits]); }
  /** Saves the narration only if it was changed here. */
  private saveNarr(t: BankTxn) { if (this.narr().trim() !== this.opened.narr.trim()) this.store.setNarration(t.id, this.narr().trim()); }
  sel = signal<BankTxn | null>(null); narr = signal(''); find = signal(''); ledger = signal(''); applyAll = signal(false);
  fmt = money; dd = dispDate; mn = monthName; abs = Math.abs;

  /** Last year's entries, so the popup's search can look there too. */
  older = signal<{ fy: string; txns: BankTxn[] } | null>(null);
  private asked = '';
  private loadOlder() {
    const fy = this.store.previousYear();
    if (!fy || this.asked === fy) return;
    this.asked = fy;
    this.store.bankTxnsOf(fy).then(txns => this.older.set({ fy, txns }))
      .catch(() => { this.asked = ''; });   // try again with the next popup
  }

  constructor() {
    effect(() => { if (this.sel()) untracked(() => this.loadOlder()); });
    const qp = inject(ActivatedRoute).snapshot.queryParamMap;
    const f = qp.get('f');
    if (f) this.filter.set(f);
    const openId = qp.get('open');   // coming from a ledger row in Reports
    if (openId && this.store.fy()?.bankTxns.some(t => t.id === openId)) this.open({ kind: 'bank', id: openId } as Row);
  }

  private all = computed<Row[]>(() => {
    const fy = this.store.fy()!;
    const b = fy.bankTxns.filter(t => !t.deleted).map<Row>(t => ({
      kind: 'bank', id: t.id, date: t.date, text: t.narration && t.narration !== t.reference ? t.narration : payerLabel(t), amount: t.credit - t.debit, ledgerId: t.ledgerId, flatNo: this.whoText(t), isFlat: this.allFlats(t),
      tagged: t.status === 'tagged', sugg: t, chq: t.chqNo, ref: t.reference, auto: t.tagSource === 'auto',
      noFlat: t.status === 'tagged' && !t.flatNo && !t.splits?.length && !!this.store.ledgerMap().get(t.ledgerId ?? '')?.isFlatLedger,
      noParty: t.status === 'tagged' && !t.flatNo && !t.vendorId && !t.splits?.length && !!this.store.ledgerMap().get(t.ledgerId ?? '')?.party,
    }));
    const m = fy.manualTxns.filter(t => !t.deleted).map<Row>(t => ({
      kind: 'manual', id: t.id, date: t.date, text: t.narration, amount: t.type === 'income' ? t.amount : -t.amount,
      ledgerId: t.ledgerId, flatNo: this.whoText(t), isFlat: this.allFlats(t), tagged: true,
    }));
    // oldest first; entries of the same day keep the bank statement's own order
    return [...b, ...m].map((r, i) => ({ r, i })).sort((a, c) => a.r.date.localeCompare(c.r.date) || a.i - c.i).map(x => x.r);
  });
  untaggedCount = computed(() => this.all().filter(r => !r.tagged || r.noFlat || r.noParty).length);
  rows = computed(() => {
    const q = this.q().trim().toLowerCase(), f = this.filter(), mo = this.month();
    return this.all().filter(r => {
      if (f === 'untagged' && r.tagged && !r.noFlat && !r.noParty) return false;
      if (f === 'tagged' && !r.tagged) return false;
      if (this.source() !== 'all' && r.kind !== this.source()) return false;
      if (mo && !r.date.startsWith(mo)) return false;
      if (q && !(r.text.toLowerCase().includes(q) || (r.ref ?? '').toLowerCase().includes(q) || (r.flatNo ?? '').toLowerCase() === q || this.store.ledgerName(r.ledgerId).toLowerCase().includes(q)
        || (Math.abs(r.amount) / 100).toString().includes(q))) return false;
      return true;
    });
  });
  totalIn = computed(() => this.rows().filter(r => r.amount > 0).reduce((s, r) => s + r.amount, 0));
  totalOut = computed(() => this.rows().filter(r => r.amount < 0).reduce((s, r) => s - r.amount, 0));
  confident = computed(() => this.rows().filter(r => !r.tagged && r.sugg && (r.sugg.confidence ?? 0) >= 0.9 && r.sugg.suggestedLedgerId
    && !this.needsWho(r.sugg.suggestedLedgerId, r.sugg.suggestedFlatNo)));

  private allFlats(t: { flatNo?: string; splits?: Split[] }) { return t.splits?.length ? t.splits.every(x => x.flatNo) : !!t.flatNo; }
  /** The flat or party shown against a row; several when the entry is shared. */
  private whoText(t: { flatNo?: string; vendorId?: string; splits?: Split[] }) {
    const one = (x: { flatNo?: string; vendorId?: string }) => x.flatNo || this.store.vendorName(x.vendorId);
    return t.splits?.length ? t.splits.map(one).join(' + ') : one(t) || undefined;
  }

  groups(t: BankTxn) {
    const order = t.credit ? ['income', 'asset', 'liability', 'fund', 'expense'] : ['expense', 'asset', 'liability', 'fund', 'income'];
    const names: Record<string, string> = { income: 'Income', expense: 'Expense', asset: 'Assets (cash, FD, flats…)', liability: 'Liabilities', fund: 'Funds' };
    const ls = this.store.master()!.ledgers.filter(l => !l.deleted && l.active && l.id !== 'SUSPENSE' && !l.isBank);
    return order.map(o => ({ label: names[o], items: ls.filter(l => l.type === o) })).filter(g => g.items.length);
  }
  similar(t: BankTxn) {
    const k = payerKeys(t)[0];
    return k ? this.store.fy()!.bankTxns.filter(x => !x.deleted && x.status === 'untagged' && x.id !== t.id && payerKeys(x)[0] === k) : [];
  }

  /** Other bank entries matching the popup's search box, newest first. */
  found(t: BankTxn) {
    const q = this.find().trim().toLowerCase();
    if (q.length < 2) return [];
    return [...this.store.fy()!.bankTxns.filter(x => !x.deleted && x.id !== t.id), ...(this.older()?.txns ?? [])]
      .filter(x => (`${x.reference} ${x.narration}`.toLowerCase().includes(q) || [x.flatNo, ...(x.splits ?? []).map(s => s.flatNo)].some(f => f?.toLowerCase() === q) || this.whoText(x)?.toLowerCase().includes(q)))
      .sort((a, b) => b.date.localeCompare(a.date));
  }
  /** What was last chosen by hand for this payer; kept with the books, so it also covers earlier years. */
  remembered(t: BankTxn) {
    for (const k of payerKeys(t)) { const p = this.store.master()!.payerMap.find(x => !x.deleted && x.payerKey === k); if (p) return p; }
    return undefined;
  }
  splitWho(t: BankTxn) { return this.whoText(t); }

  open(r: Row) {
    if (r.kind === 'manual') { this.router.navigate(['/entry'], { queryParams: { id: r.id } }); return; }
    const t = this.store.fy()!.bankTxns.find(x => x.id === r.id)!;
    this.store.ensurePartyAccounts();
    this.sel.set(t);
    this.narr.set(t.narration);
    this.find.set('');
    this.ledger.set(t.status === 'tagged' ? t.ledgerId ?? '' : t.suggestedLedgerId ?? '');
    const flat = t.status === 'tagged' ? t.flatNo : t.suggestedFlatNo;
    this.party.set(t.vendorId ? 'v:' + t.vendorId : flat ? 'f:' + flat : '');
    this.applyAll.set(false);
    this.opened = { narr: t.narration, vendor: t.vendorId ?? '', ledger: this.ledger(), party: this.party(), tag: this.tagOf(t) };
    this.splits.set(toRows(t.splits ?? [])); this.splitMode.set(!!t.splits?.length);
  }
  startSplit(t: BankTxn) { this.splitMode.set(true); this.splits.set([{ key: this.party(), amount: null }, { key: '', amount: null }]); }
  canSave(t: BankTxn) {
    if (!this.ledger()) return false;
    if (!this.takesParty()) return true;
    return this.splitMode() ? splitOk(this.splits(), t.credit || t.debit) : !!this.party();
  }
  useSuggestion(t: BankTxn) { this.store.tag([t.id], t.suggestedLedgerId!, t.suggestedFlatNo); this.sel.set(null); }
  save(t: BankTxn) {
    if (this.takesParty() && this.splitMode()) {
      this.store.tagSplit(t.id, this.ledger(), toSplits(this.splits()));
      this.saveNarr(t);
      this.sel.set(null);
      return;
    }
    const ids = [t.id, ...(this.applyAll() ? this.similar(t).map(x => x.id) : [])];
    // someone else tagged it while this was open, and the tag was left alone here: keep theirs
    const now = this.store.fy()!.bankTxns.find(x => x.id === t.id);
    const theirs = !!now && this.tagOf(now) !== this.opened.tag && this.ledger() === this.opened.ledger && this.party() === this.opened.party && !this.applyAll();
    if (!theirs) this.store.tag(ids, this.ledger(), this.takesParty() || this.optionalParty() ? this.flatOf(this.party()) : undefined);
    this.saveNarr(t);
    // an older link to a party, on an account that takes none, stays until the account is changed
    if (this.takesParty() || this.optionalParty()) for (const id of ids) this.store.setVendor(id, this.vendorOf(this.party()));
    else if (this.ledger() !== this.opened.ledger) this.store.setVendor(t.id, '');
    this.sel.set(null);
  }
  period() {
    const m = this.month();
    return m ? periodText(m + '-01', monthEnd(m)) : periodText(this.store.range().from, this.store.lastDay());
  }
  /** CSV of the entries currently listed (respects the filter, search and month). Opens in Excel. */
  download() {
    const f = (p: number) => (p / 100).toFixed(2);
    const bank = new Map(this.store.fy()!.bankTxns.map(t => [t.id, t]));
    const data = this.rows().map(r => {
      const t = bank.get(r.id);
      const account = r.tagged ? this.store.ledgerName(r.ledgerId) : '';
      return [r.date, t?.chqNo ?? '', t?.reference ?? '', t ? t.narration : r.text, account, r.flatNo ?? '',
        r.amount < 0 ? f(-r.amount) : '', r.amount > 0 ? f(r.amount) : '', r.tagged ? 'Tagged' : 'Untagged', r.kind === 'manual' ? 'Manual' : 'Bank'];
    });
    downloadCsv(`entries-${this.store.fyLabel()}${this.filter() !== 'all' ? '-' + this.filter() : ''}${this.source() !== 'all' ? '-' + this.source() : ''}.csv`, [
      ['Date', 'Chq no', 'Reference', 'Narration', 'Account head', 'Party', 'Debit', 'Credit', 'Status', 'Source'], ...data,
      ['', '', '', 'Total', '', '', f(this.totalOut()), f(this.totalIn()), '', '']]);
  }
  saveNarration(t: BankTxn) { this.saveNarr(t); this.sel.set(null); }
  clear(t: BankTxn) { this.store.untag(t.id); this.sel.set(null); }
  acceptAll() {
    const ids = this.confident().map(r => r.id);
    for (const id of ids) { const t = this.store.fy()!.bankTxns.find(x => x.id === id)!; this.store.tag([id], t.suggestedLedgerId!, t.suggestedFlatNo, 'manual'); }
  }
}
