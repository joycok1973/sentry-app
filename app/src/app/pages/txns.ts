import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AppBar, Sheet } from '../ui';
import { Store } from '../core/store.service';
import { payerKeys, payerLabel } from '../core/tagging';
import { dispDate, downloadCsv, money, monthName, paiseToRupees, rupeesToPaise } from '../core/utils';
import { BankTxn } from '../core/models';

interface Row {
  kind: 'bank' | 'manual'; id: string; date: string; text: string; amount: number;
  ledgerId?: string; flatNo?: string; tagged: boolean; sugg?: BankTxn; chq?: string; ref?: string; auto?: boolean; noFlat?: boolean;
}

@Component({
  selector: 'app-txns',
  imports: [AppBar, Sheet, FormsModule, RouterLink],
  template: `
    <app-bar title="Entries">
      <button class="icon-btn" (click)="download()" aria-label="Download CSV" title="Download the entries shown">⇩</button>
      @if (store.canEdit()) { <a class="icon-btn" routerLink="/entry" aria-label="Add">＋</a> }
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
                @if (r.tagged) { · {{ store.ledgerName(r.ledgerId) }}@if (r.flatNo) { · Flat {{ r.flatNo }} }@if (r.auto) { · <i>auto</i> }@if (r.noFlat) { · <b class="out">flat not set</b> } }
                @else if (r.sugg?.suggestedLedgerId) { · <i class="out">Suggest: {{ store.ledgerName(r.sugg!.suggestedLedgerId) }}@if (r.sugg!.suggestedFlatNo) { · {{ r.sugg!.suggestedFlatNo }} }</i> }
              </div>
            </div>
            <div class="amt" [class.in]="r.amount>0" [class.out]="r.amount<0">{{ r.amount>0?'+':'−' }}{{ fmt(abs(r.amount)) }}</div>
          </div>
        }
      </div>
      <div class="only-d" style="overflow-x:auto">
        <table class="tbl">
          <thead><tr><th>Date</th><th>Reference</th><th>Narration</th><th>Account head</th><th>Flat</th><th class="num">Debit</th><th class="num">Credit</th></tr></thead>
          <tbody>
            @for (r of rows(); track r.id) {
              <tr class="click" [class.sel]="picked()===r.id" (click)="picked.set(r.id)">
                <td style="white-space:nowrap">{{ dd(r.date) }}</td>
                <td class="dim" style="word-break:break-word;max-width:260px">{{ r.ref }}@if (r.chq) { <br>Chq {{ r.chq }} }</td>
                <td style="max-width:240px">{{ r.text }}</td>
                <td class="acct" title="Open to tag or edit" (click)="$event.stopPropagation(); picked.set(r.id); open(r)">@if (r.tagged) { {{ store.ledgerName(r.ledgerId) }}@if (r.noFlat) { <b class="out"> · flat not set</b> } } @else if (r.sugg?.suggestedLedgerId) { <i class="out">Suggest: {{ store.ledgerName(r.sugg!.suggestedLedgerId) }}</i> } @else { <span class="out">Untagged</span> }</td>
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
          <input class="in" style="width:100%" placeholder="Search other entries: name, reference or flat" [ngModel]="find()" (ngModelChange)="find.set($event)">
          @let past = found(t);
          @if (find().trim().length > 1) { <div class="muted" style="margin-top:6px">{{ past.length }} found in {{ store.fyLabel() }}</div> }
          <div style="max-height:180px;overflow:auto">
            @for (p of past; track p.id) {
              <div style="display:flex;gap:8px;padding:4px 0;border-bottom:1px solid var(--bg)">
                <span style="white-space:nowrap">{{ dd(p.date) }}</span>
                <span style="flex:1;min-width:0;word-break:break-all">{{ p.reference }}<br>@if (p.splits?.length) { Flats {{ splitFlats(p) }} } @else if (p.flatNo) { Flat <b>{{ p.flatNo }}</b> } @else if (p.ledgerId) { {{ store.ledgerName(p.ledgerId) }} } @else { <span class="out">Untagged</span> }</span>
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
        @if (t.status==='untagged' && t.suggestedLedgerId && store.canEdit() && !(store.ledgerMap().get(t.suggestedLedgerId)?.isFlatLedger && !t.suggestedFlatNo)) {
          <div class="banner ok">
            Suggested: <b>{{ store.ledgerName(t.suggestedLedgerId) }}</b>@if (t.suggestedFlatNo) { · Flat <b>{{ t.suggestedFlatNo }}</b> }
            <br><small>{{ t.reason }} · {{ ((t.confidence||0)*100).toFixed(0) }}%</small>
            <div style="margin-top:8px"><button class="btn small" (click)="useSuggestion(t)">Use suggestion</button></div>
          </div>
        }
        @if (store.canEdit() && t.debit > 0 && matchInv(t).length) {
          <div class="banner">Matches pending invoice@if (matchInv(t).length > 1) { s }:
            @for (i of matchInv(t); track i.id) {
              <div style="margin-top:6px"><b>{{ i.vendor }}</b>@if (i.reference) { · {{ i.reference }} }
                <button class="btn small" style="margin-left:6px" (click)="payInvoice(i.id, t)">Mark paid</button></div>
            }
          </div>
        }
        @if (store.canEdit()) {
          <label class="f">Narration
            <input [ngModel]="narr()" (ngModelChange)="narr.set($event)" placeholder="Add details, e.g. Flat 5A maintenance April">
          </label>
          <label class="f">Account head
            <select [ngModel]="ledger()" (ngModelChange)="ledger.set($event)">
              <option value="">Select…</option>
              @for (g of groups(t); track g.label) {
                <optgroup [label]="g.label">@for (l of g.items; track l.id) { <option [value]="l.id">{{ l.name }}</option> }</optgroup>
              }
            </select>
          </label>
          @if (isFlatLedger() && splitMode()) {
            <div class="f">Split between flats (total ₹{{ fmt(t.credit || t.debit) }})
              @for (s of splits(); track $index) {
                <div class="row-btns" style="margin-bottom:6px">
                  <select style="flex:1" [ngModel]="s.flatNo" (ngModelChange)="setSplit($index, 'flatNo', $event)">
                    <option value="">Flat…</option>
                    @for (f of store.flatsList(); track f.id) { <option [value]="f.flatNo">{{ f.flatNo }}@if (f.ownerName) { — {{ f.ownerName }} }</option> }
                  </select>
                  <input type="number" inputmode="decimal" step="0.01" style="width:120px" placeholder="₹ amount" [ngModel]="s.amount" (ngModelChange)="setSplit($index, 'amount', $event)">
                  <button class="btn small ghost" (click)="dropSplit($index)" aria-label="Remove">✕</button>
                </div>
              }
              <div class="row-btns">
                <button class="btn small ghost" (click)="addSplit(t)">＋ Add flat</button>
                <button class="btn small ghost" (click)="evenSplit(t)">Divide equally</button>
                <button class="btn small ghost" (click)="splitMode.set(false)">Single flat</button>
              </div>
              <p [class]="splitLeft(t) === 0 ? 'muted' : 'out'" style="margin:6px 0 0">{{ splitLeft(t) === 0 ? 'Fully allocated ✓' : (splitLeft(t) > 0 ? '₹' + fmt(splitLeft(t)) + ' left to allocate' : '₹' + fmt(-splitLeft(t)) + ' over') }}</p>
            </div>
          } @else if (isFlatLedger()) {
            <label class="f">Flat no.
              <select [ngModel]="flat()" (ngModelChange)="flat.set($event)">
                <option value="">Select flat…</option>
                @for (f of store.flatsList(); track f.id) { <option [value]="f.flatNo">{{ f.flatNo }} — {{ f.ownerName }}</option> }
              </select>
            </label>
            <button class="btn small ghost" style="margin-bottom:12px" (click)="startSplit(t)">One payment for several flats? Split it</button>
          }
          @if (similar(t).length && !splitMode()) {
            <label style="display:flex;gap:8px;align-items:center;margin-bottom:12px">
              <input type="checkbox" [ngModel]="applyAll()" (ngModelChange)="applyAll.set($event)"> Apply to {{ similar(t).length }} similar untagged entries
            </label>
          }
          <div class="row-btns">
            <button class="btn" style="flex:1" [disabled]="!canSave(t)" (click)="save(t)">Save</button>
            <button class="btn ghost" (click)="saveNarration(t)">Save narration only</button>
            @if (t.status==='tagged') { <button class="btn ghost" (click)="clear(t)">Clear tag</button> }
          </div>
        } @else {
          <p>{{ t.status==='tagged' ? store.ledgerName(t.ledgerId) : 'Not tagged' }}</p>
        }
        @if (t.linkedTxnId) { <p class="muted" style="margin-top:10px">Bank charge linked to the adjacent NEFT transfer.</p> }
      </app-sheet>
    }
  `,
})
export class Txns {
  store = inject(Store);
  private router = inject(Router);
  filters = [{ k: 'all', l: 'All' }, { k: 'untagged', l: 'To tag' }, { k: 'tagged', l: 'Tagged' }];
  sources = [{ k: 'all', l: 'All' }, { k: 'bank', l: 'Bank' }, { k: 'manual', l: 'Manual' }];
  source = signal('all');
  filter = signal('all'); q = signal(''); month = signal('');
  picked = signal('');   // row highlighted in the table
  splitMode = signal(false); splits = signal<{ flatNo: string; amount: number | null }[]>([]);
  sel = signal<BankTxn | null>(null); narr = signal(''); find = signal(''); ledger = signal(''); flat = signal(''); applyAll = signal(false);
  fmt = money; dd = dispDate; mn = monthName; abs = Math.abs;

  constructor() {
    const qp = inject(ActivatedRoute).snapshot.queryParamMap;
    const f = qp.get('f');
    if (f) this.filter.set(f);
    const openId = qp.get('open');   // coming from a ledger row in Reports
    if (openId && this.store.fy()?.bankTxns.some(t => t.id === openId)) this.open({ kind: 'bank', id: openId } as Row);
  }

  private all = computed<Row[]>(() => {
    const fy = this.store.fy()!;
    const b = fy.bankTxns.filter(t => !t.deleted).map<Row>(t => ({
      kind: 'bank', id: t.id, date: t.date, text: t.narration && t.narration !== t.reference ? t.narration : payerLabel(t), amount: t.credit - t.debit, ledgerId: t.ledgerId, flatNo: t.splits?.length ? t.splits.map(x => x.flatNo).join(' + ') : t.flatNo,
      tagged: t.status === 'tagged', sugg: t, chq: t.chqNo, ref: t.reference, auto: t.tagSource === 'auto',
      noFlat: t.status === 'tagged' && !t.flatNo && !t.splits?.length && !!this.store.ledgerMap().get(t.ledgerId ?? '')?.isFlatLedger,
    }));
    const m = fy.manualTxns.filter(t => !t.deleted).map<Row>(t => ({
      kind: 'manual', id: t.id, date: t.date, text: t.narration, amount: t.type === 'income' ? t.amount : -t.amount,
      ledgerId: t.ledgerId, flatNo: t.flatNo, tagged: true,
    }));
    // oldest first; entries of the same day keep the bank statement's own order
    return [...b, ...m].map((r, i) => ({ r, i })).sort((a, c) => a.r.date.localeCompare(c.r.date) || a.i - c.i).map(x => x.r);
  });
  untaggedCount = computed(() => this.all().filter(r => !r.tagged || r.noFlat).length);
  rows = computed(() => {
    const q = this.q().trim().toLowerCase(), f = this.filter(), mo = this.month();
    return this.all().filter(r => {
      if (f === 'untagged' && r.tagged && !r.noFlat) return false;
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
    && (!this.store.ledgerMap().get(r.sugg.suggestedLedgerId)?.isFlatLedger || r.sugg.suggestedFlatNo)));

  isFlatLedger = computed(() => !!this.store.ledgerMap().get(this.ledger())?.isFlatLedger);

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
    return this.store.fy()!.bankTxns.filter(x => !x.deleted && x.id !== t.id
      && (`${x.reference} ${x.narration}`.toLowerCase().includes(q) || [x.flatNo, ...(x.splits ?? []).map(s => s.flatNo)].some(f => f?.toLowerCase() === q)))
      .sort((a, b) => b.date.localeCompare(a.date));
  }
  /** What was last chosen by hand for this payer; kept with the books, so it also covers earlier years. */
  remembered(t: BankTxn) {
    for (const k of payerKeys(t)) { const p = this.store.master()!.payerMap.find(x => !x.deleted && x.payerKey === k); if (p) return p; }
    return undefined;
  }
  splitFlats(t: BankTxn) { return t.splits!.map(s => s.flatNo).join(' + '); }

  open(r: Row) {
    if (r.kind === 'manual') { this.router.navigate(['/entry'], { queryParams: { id: r.id } }); return; }
    const t = this.store.fy()!.bankTxns.find(x => x.id === r.id)!;
    this.sel.set(t);
    this.narr.set(t.narration);
    this.find.set('');
    this.ledger.set(t.status === 'tagged' ? t.ledgerId ?? '' : t.suggestedLedgerId ?? '');
    this.flat.set(t.status === 'tagged' ? t.flatNo ?? '' : t.suggestedFlatNo ?? '');
    this.applyAll.set(false);
    if (t.splits?.length) { this.splits.set(t.splits.map(s => ({ flatNo: s.flatNo, amount: paiseToRupees(s.amount) }))); this.splitMode.set(true); }
    else { this.splits.set([]); this.splitMode.set(false); }
  }
  startSplit(t: BankTxn) { this.splitMode.set(true); this.splits.set([{ flatNo: this.flat(), amount: null }, { flatNo: '', amount: null }]); }
  setSplit(i: number, k: 'flatNo' | 'amount', v: string | number | null) { this.splits.update(a => a.map((s, n) => n === i ? { ...s, [k]: v } : s)); }
  dropSplit(i: number) { this.splits.update(a => a.filter((_, n) => n !== i)); }
  addSplit(t: BankTxn) { this.splits.update(a => [...a, { flatNo: '', amount: paiseToRupees(Math.max(0, this.splitLeft(t))) || null }]); }
  evenSplit(t: BankTxn) {
    const n = this.splits().length, total = t.credit || t.debit; if (!n) return;
    const base = Math.floor(total / n);
    this.splits.update(a => a.map((s, i) => ({ ...s, amount: paiseToRupees(i === n - 1 ? total - base * (n - 1) : base) })));
  }
  splitLeft(t: BankTxn) { return (t.credit || t.debit) - this.splits().reduce((s, x) => s + rupeesToPaise(Number(x.amount) || 0), 0); }
  canSave(t: BankTxn) {
    if (!this.ledger()) return false;
    if (!this.isFlatLedger()) return true;
    if (!this.splitMode()) return !!this.flat();
    const f = this.splits().map(s => s.flatNo);
    return f.length >= 2 && f.every(x => x) && new Set(f).size === f.length && this.splitLeft(t) === 0 && this.splits().every(s => (Number(s.amount) || 0) > 0);
  }
  useSuggestion(t: BankTxn) { this.store.tag([t.id], t.suggestedLedgerId!, t.suggestedFlatNo); this.sel.set(null); }
  save(t: BankTxn) {
    if (this.isFlatLedger() && this.splitMode()) {
      this.store.tagSplit(t.id, this.ledger(), this.splits().map(s => ({ flatNo: s.flatNo, amount: rupeesToPaise(Number(s.amount) || 0) })));
      this.store.setNarration(t.id, this.narr().trim());
      this.sel.set(null);
      return;
    }
    const ids = [t.id, ...(this.applyAll() ? this.similar(t).map(x => x.id) : [])];
    this.store.tag(ids, this.ledger(), this.isFlatLedger() ? this.flat() : undefined);
    this.store.setNarration(t.id, this.narr().trim());
    this.sel.set(null);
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
      ['Date', 'Chq no', 'Reference', 'Narration', 'Account head', 'Flat', 'Debit', 'Credit', 'Status', 'Source'], ...data,
      ['', '', '', 'Total', '', '', f(this.totalOut()), f(this.totalIn()), '', '']]);
  }
  matchInv(t: BankTxn) { return this.store.invoices().filter(i => i.status === 'pending' && i.amount === t.debit); }
  payInvoice(id: string, t: BankTxn) { this.store.markInvoicePaid(id, t.date, t.reference.slice(0, 60), t.id); }
  saveNarration(t: BankTxn) { this.store.setNarration(t.id, this.narr().trim()); this.sel.set(null); }
  clear(t: BankTxn) { this.store.untag(t.id); this.sel.set(null); }
  acceptAll() {
    const ids = this.confident().map(r => r.id);
    for (const id of ids) { const t = this.store.fy()!.bankTxns.find(x => x.id === id)!; this.store.tag([id], t.suggestedLedgerId!, t.suggestedFlatNo, 'manual'); }
  }
}
