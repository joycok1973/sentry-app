import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AppBar, Sheet } from '../ui';
import { Store } from '../core/store.service';
import { Attachment, Invoice, Side } from '../core/models';
import { PreparedFile, prepareFile } from '../core/attach';
import { dispDate, fyLabelOf, money, paiseToRupees, rupeesToPaise, todayIso, uuid, downloadCsv, periodText } from '../core/utils';
import { balance, partyKey, posted, sideOf, allows, showsOf, subTypeOf, typeOf } from '../core/parties';
import { PartySelect } from '../core/party-select';
import { ShareButtons } from '../core/share-buttons';

/** Receivable bills (we raise) and payable bills (raised on us). Saving one posts it to the books on its date. */
@Component({
  selector: 'app-invoices',
  imports: [AppBar, Sheet, FormsModule, RouterLink, PartySelect, ShareButtons],
  template: `
    <app-bar title="Receivables & Payables" [back]="true">
      <button type="button" class="round-btn" (click)="csv()" aria-label="Download CSV" title="Download CSV"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 11l5 5 5-5M5 20h14"/></svg></button>
      <app-share [csv]="shareRows" [heading]="side() === 'payable' ? 'Payables' : 'Receivables'" [period]="period()" />
      @if (store.canEdit()) { <button class="round-btn" (click)="add()" aria-label="Add bill"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></button> }
    </app-bar>
    <div class="page">
      <div class="seg">
        <button [class.on]="side()==='payable'" (click)="side.set('payable')">Payable</button>
        <button [class.on]="side()==='receivable'" (click)="side.set('receivable')">Receivable</button>
      </div>
      <div class="grid2" style="margin-bottom:12px">
        <div class="stat"><div class="k">{{ side() === 'payable' ? 'To pay' : 'To receive (besides MMC)' }}</div><div class="v" [class.out]="owed() !== null && owed()! > 0">{{ owed() === null ? '…' : fmt(owed()!) }}</div></div>
        <a class="stat" routerLink="/vendor-statements" [queryParams]="{ side: side() }"><div class="k">Party by party</div><div class="v">Statements ›</div></a>
      </div>
      @if (side() === 'receivable') { <p class="muted" style="margin:0 0 8px;font-size:12.5px">Monthly maintenance is raised under Parties → Flats and shown on <a routerLink="/reports" [queryParams]="{ tab: 'fo' }">Flats Due</a>.</p> }
      <input class="in searchbox" placeholder="Search party, reference, narration" [ngModel]="q()" (ngModelChange)="q.set($event)">
      <div class="list only-m">
        @for (i of rows(); track i.id) {
          <div class="item" (click)="view(i)">
            <div class="main">
              <div class="t">{{ nameOf(i) }}@if (i.reference) { <span class="muted"> · {{ i.reference }}</span> }</div>
              <div class="s">{{ dd(i.date) }}@if (i.narration) { · {{ i.narration }} }@if (i.attachments.length) { · 📎{{ i.attachments.length }} }</div>
              <div class="s">{{ headText(i) }}</div>
            </div>
            <div class="amt">{{ fmt(i.amount) }}</div>
          </div>
        } @empty { <div class="empty">No bills here. Add one with ＋.</div> }
      </div>
    </div>

    <div class="page only-d" style="padding-top:0;overflow-x:auto">
      <table class="tbl">
        <thead><tr><th>Date</th><th>Party</th><th>Reference</th><th>Narration</th><th>Posted to</th><th>Files</th><th class="num">Amount</th></tr></thead>
        <tbody>
          @for (i of rows(); track i.id) {
            <tr class="click" (click)="view(i)">
              <td style="white-space:nowrap">{{ dd(i.date) }}</td><td><b>{{ nameOf(i) }}</b></td><td>{{ i.reference }}</td><td>{{ i.narration }}</td><td>{{ headText(i) }}</td>
              <td>@if (i.attachments.length) { 📎{{ i.attachments.length }} }</td>
              <td class="num">{{ fmt(i.amount) }}</td>
            </tr>
          }
        </tbody>
        <tfoot><tr style="background:var(--bg)"><td colspan="6"><b>Total ({{ rows().length }})</b></td><td class="num"><b>{{ fmt(shownTotal()) }}</b></td></tr></tfoot>
      </table>
    </div>

    @if (mode()==='view' && cur(); as i) {
      <app-sheet (closed)="close()">
        <h2 style="font-size:17px">{{ nameOf(i) }}</h2>
        <p class="muted" style="margin:2px 0 10px">{{ dd(i.date) }}@if (i.reference) { · Ref {{ i.reference }} }</p>
        <div class="stat" style="margin-bottom:10px"><div class="k">Amount</div><div class="v">₹{{ fmt(i.amount) }}</div></div>
        <p class="muted">{{ headText(i) }}</p>
        @if (i.narration) { <p>{{ i.narration }}</p> }
        @if (store.canEdit() && otherYear(i)) { <div class="banner">This bill belongs to {{ otherYear(i) }}. Change to that year to edit or delete it.</div> }
        @if (i.attachments.length) {
          <h3 style="font-size:13px;color:var(--muted);margin:10px 0 6px">ATTACHMENTS</h3>
          <div class="list">
            @for (a of i.attachments; track a.path) {
              <div class="item" (click)="open(a)"><div class="main"><div class="t">{{ a.type==='application/pdf' ? '📄' : '🖼️' }} {{ a.name }}</div><div class="s">{{ kb(a.size) }}</div></div>›</div>
            }
          </div>
        }
      </app-sheet>
    }

    @if (mode()==='edit') {
      <app-sheet (closed)="close()">
        <h2 style="font-size:17px;margin-bottom:12px">{{ editId() ? 'Edit' : 'Add' }} {{ side() }} bill</h2>
        <label class="f">{{ side() === 'payable' ? 'Payable' : 'Receivable' }} account
          <select (change)="setAccount($any($event.target).value)">
            <option value="" [selected]="!account()">Select…</option>
            @for (l of accounts(); track l.id) { <option [value]="l.id" [selected]="l.id === account()">{{ l.name }}</option> }
          </select></label>
        <app-party-select [value]="party()" label="Party" [account]="account()" (picked)="party.set($event)" />
        <p class="muted" style="margin-top:-6px">Not in the list? <a routerLink="/vendors">Add a party</a>. Dues from before this year go under <a routerLink="/opening">Opening balance</a>.</p>
        @if (before()) { <div class="banner">This was entered as owed from before. Dues from before are now entered under More → Opening balance.</div> }
        @else {
          <label class="f">{{ side() === 'payable' ? 'Expense' : 'Income' }} head
            <select (change)="head.set($any($event.target).value)">
              <option value="" [selected]="!head()">Select…</option>
              @for (l of heads(); track l.id) { <option [value]="l.id" [selected]="l.id === head()">{{ l.name }}</option> }
            </select></label>
        }
        <label class="f">Bill date<input type="date" [ngModel]="date()" (ngModelChange)="date.set($event)"></label>
        <label class="f">Reference (bill no.)<input [ngModel]="reference()" (ngModelChange)="reference.set($event)"></label>
        <label class="f">Narration<input [ngModel]="narration()" (ngModelChange)="narration.set($event)" placeholder="e.g. Lift AMC yearly Apr 2026 - Mar 2027"></label>
        <label class="f">Total amount (₹)<input type="number" inputmode="decimal" step="0.01" [ngModel]="amount()" (ngModelChange)="amount.set($event)"></label>
        @if (cur() && !isPosted()) { <div class="banner">This entry is a note only, not in the accounts. Post it only if it is still unpaid: a paid one is already in your expenses.</div> }

        <div class="f">Attachments (PDF, scan or photo)
          @for (a of existing(); track a.path) {
            <div class="item" style="padding:8px 0" (click)="open(a)"><div class="main"><div class="t">{{ a.type==='application/pdf' ? '📄' : '🖼️' }} {{ a.name }}</div><div class="s">{{ kb(a.size) }} · tap to open</div></div>
              <button class="btn small ghost" (click)="$event.stopPropagation(); dropExisting(a)">Remove</button></div>
          }
          @for (f of files(); track $index) {
            <div class="item" style="cursor:default;padding:8px 0"><div class="main"><div class="t">{{ f.name }}</div><div class="s">{{ kb(f.size) }} · will upload on save</div></div>
              <button class="btn small ghost" (click)="dropNew($index)">Remove</button></div>
          }
          <label class="btn ghost small" style="margin-top:6px">＋ Add file or take photo
            <input type="file" hidden style="display:none" multiple accept="image/*,application/pdf" (change)="pick($event)"></label>
        </div>
        @if (err()) { <div class="banner err">{{ err() }}</div> }
        <div class="row-btns">
          <button class="btn" style="flex:1" [disabled]="busy()" (click)="save()">@if (busy()) { <span class="spin"></span> Saving… } @else { Save }</button>
          @if (cur(); as i) { <button class="btn danger" [disabled]="busy()" (click)="del(i)">Delete</button> }
        </div>
      </app-sheet>
    }

    @if (mode()==='file') {
      <app-sheet (closed)="closeFile()">
        <h2 style="font-size:16px;margin-bottom:10px;word-break:break-all">{{ fileName() }}</h2>
        @if (fileErr()) { <div class="banner err">{{ fileErr() }}</div> }
        @else if (!fileUrl()) { <p><span class="spin"></span> Loading…</p> }
        @else if (fileType().startsWith('image/')) { <img [src]="fileUrl()" style="width:100%;border-radius:12px" alt="Attachment"> }
        @else { <a class="btn block" [href]="fileUrl()" target="_blank" rel="noopener">Open PDF</a> }
      </app-sheet>
    }
  `,
})
export class Invoices {
  period() { return periodText(this.store.range().from, this.store.lastDay()); }
  shareRows = () => this.csv();
  store = inject(Store);
  fmt = money; dd = dispDate;
  q = signal('');
  side = signal<Side>('payable');
  nameOf = (i: Invoice) => this.store.partyName(partyKey(i)) || i.vendor || '(no party)';
  headText = (i: Invoice) => !posted(i) ? 'Note only, not in the accounts'
    : i.headId === 'FUND' ? `Owed from before · ${this.store.ledgerName(i.accountId)}` : `${this.store.ledgerName(i.headId)} · ${this.store.ledgerName(i.accountId)}`;
  mode = signal<'none' | 'view' | 'edit' | 'file'>('none');
  cur = signal<Invoice | null>(null);
  isPosted = () => !!this.cur() && posted(this.cur()!);

  // edit form
  editId = signal(''); party = signal(''); account = signal(''); head = signal(''); before = signal(false);
  date = signal(todayIso()); reference = signal(''); narration = signal(''); amount = signal<number | null>(null);
  existing = signal<Attachment[]>([]); files = signal<PreparedFile[]>([]); err = signal(''); busy = signal(false);
  // file viewer
  fileName = signal(''); fileType = signal(''); fileUrl = signal(''); fileErr = signal('');

  accounts = computed(() => this.store.partyAccounts(this.side(), true));
  heads = computed(() => this.store.master()!.ledgers.filter(l => !l.deleted && l.active && l.type === (this.side() === 'payable' ? 'expense' : 'income')));
  owed = computed(() => { const l = this.store.partyLines(); return l ? balance(l, this.side()).balance : null; });
  shownTotal = computed(() => this.rows().reduce((s, i) => s + i.amount, 0));
  rows = computed(() => {
    const q = this.q().trim().toLowerCase();
    return this.store.invoices().filter(i => sideOf(i) === this.side() && (!q || `${this.nameOf(i)} ${i.reference} ${i.narration}`.toLowerCase().includes(q)));
  });
  kb = (n: number) => n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';

  constructor() {
    const q = inject(ActivatedRoute).snapshot.queryParamMap;
    const opened = this.store.invoices().find(i => i.id === q.get('open'));
    if (opened) { this.side.set(sideOf(opened)); this.view(opened); }
    else if (q.get('side') === 'receivable') this.side.set('receivable');
  }

  /** The other financial year a posted bill belongs to: its posting can only be changed from there. */
  otherYear(i: Invoice) {
    const fy = fyLabelOf(i.date, this.store.cfg().fyStartMonth);
    return posted(i) && fy !== this.store.fyLabel() ? fy : '';
  }
  /** Straight into the form; someone who cannot change it gets a read-only view. */
  view(i: Invoice) { this.cur.set(i); if (this.store.canEdit() && !this.otherYear(i)) this.edit(i); else this.mode.set('view'); }
  close() { this.mode.set('none'); this.cur.set(null); this.err.set(''); this.files.set([]); }

  add() {
    this.store.ensurePartyAccounts();
    this.editId.set(''); this.party.set(''); this.account.set(this.store.partyAccounts(this.side())[0]?.id ?? ''); this.head.set(''); this.before.set(false);
    this.date.set(todayIso()); this.reference.set(''); this.narration.set('');
    this.amount.set(null); this.existing.set([]); this.files.set([]); this.err.set(''); this.cur.set(null); this.mode.set('edit');
  }
  edit(i: Invoice) {
    this.store.ensurePartyAccounts();
    this.editId.set(i.id); this.party.set(partyKey(i)); this.account.set(i.accountId ?? this.store.partyAccounts(sideOf(i))[0]?.id ?? '');
    this.before.set(i.headId === 'FUND'); this.head.set(i.headId === 'FUND' ? '' : i.headId ?? '');
    this.date.set(i.date); this.reference.set(i.reference); this.narration.set(i.narration);
    this.amount.set(paiseToRupees(i.amount)); this.existing.set([...i.attachments]); this.files.set([]); this.err.set(''); this.mode.set('edit');
  }
  /** Changing the account drops a party that the new one does not offer. */
  setAccount(id: string) {
    this.account.set(id);
    const key = this.party(), l = this.store.ledgerMap().get(id);
    if (!key || !l) return;
    const v = this.store.vendors().find(x => 'v:' + x.id === key);
    if (!allows(showsOf(l), v ? typeOf(v) : 'receivable', v ? subTypeOf(v) : 'Flat')) this.party.set('');
  }

  async pick(ev: Event) {
    const input = ev.target as HTMLInputElement;
    this.err.set('');
    try {
      const added: PreparedFile[] = [];
      for (const f of Array.from(input.files ?? [])) added.push(await prepareFile(f));
      this.files.update(a => [...a, ...added]);
    } catch (e) { this.err.set(e instanceof Error ? e.message : 'Could not read the file'); }
    input.value = '';
  }
  dropNew(i: number) { this.files.update(a => a.filter((_, k) => k !== i)); }
  /** Takes effect when the bill is saved. The file stays on the server, so History can still open it. */
  dropExisting(a: Attachment) { this.existing.update(l => l.filter(x => x.path !== a.path)); }

  async save() {
    const amt = rupeesToPaise(this.amount() ?? 0), key = this.party(), head = this.before() ? 'FUND' : this.head();
    const old = this.editId() ? this.store.invoices().find(x => x.id === this.editId()) : undefined;
    // an entry made before bills were posted can still be saved as the note it is
    const memo = !!old && !posted(old) && !head;
    if (!key || !this.date() || amt <= 0) { this.err.set('Enter the party, date and the total amount'); return; }
    if (!memo) {
      if (!this.account() || !head) { this.err.set('Choose the account and the head'); return; }
      if (fyLabelOf(this.date(), this.store.cfg().fyStartMonth) !== this.store.fyLabel()) { this.err.set(`The bill date must be in ${this.store.fyLabel()}, the year that is open`); return; }
    }
    const vendorId = key.startsWith('v:') ? key.slice(2) : undefined, flatNo = key.startsWith('f:') ? key.slice(2) : undefined;
    const rec: Invoice = {
      id: this.editId() || uuid(), kind: this.side(), accountId: memo ? undefined : this.account(), headId: memo ? undefined : head,
      vendorId, flatNo, vendor: this.store.partyName(key), date: this.date(), reference: this.reference().trim(), narration: this.narration().trim(),
      amount: amt, status: old?.status ?? 'pending', paidDate: old?.paidDate, paidNote: old?.paidNote, paidTxnId: old?.paidTxnId,
      attachments: [...this.existing()], rev: old?.rev ?? 0, updatedAt: '', updatedBy: '',
    };
    this.busy.set(true); this.err.set('');
    try { await this.store.saveInvoice(rec, this.files()); this.close(); }
    catch (e) { this.err.set('Could not upload the attachment: ' + (e instanceof Error ? e.message : e) + '. Check your connection and try again.'); }
    finally { this.busy.set(false); }
  }
  del(i: Invoice) {
    const paid = balance(this.store.partyLines() ?? [], sideOf(i), partyKey(i)).paid;
    const warn = paid ? ` Money of ${this.fmt(paid)} is linked to this party; it will stay and show as an advance if nothing else is owed.` : '';
    if (confirm(`Delete the bill of ${this.nameOf(i)}?${warn}`)) { this.store.removeInvoice(i.id); this.close(); }
  }

  async open(a: Attachment) {
    this.fileName.set(a.name); this.fileType.set(a.type); this.fileUrl.set(''); this.fileErr.set(''); this.mode.set('file');
    try { this.fileUrl.set(URL.createObjectURL(new Blob([await this.store.attachmentBlob(a.path)], { type: a.type }))); }
    catch (e) { this.fileErr.set(e instanceof Error ? e.message : 'Could not load the file'); }
  }
  closeFile() { if (this.fileUrl()) URL.revokeObjectURL(this.fileUrl()); this.mode.set(this.store.canEdit() && !(this.cur() && this.otherYear(this.cur()!)) ? 'edit' : 'view'); }
  private rs = (p: number) => (p / 100).toFixed(2);
  csv() {
    downloadCsv(`${this.side()}s.csv`, [
      ['Date', 'Party', 'Reference', 'Narration', 'Posted to', 'Attachments', 'Amount'],
      ...this.rows().map(i => [i.date, this.nameOf(i), i.reference, i.narration, this.headText(i), i.attachments.map(a => a.name).join('; '), this.rs(i.amount)]),
      ['', 'Total', '', '', '', '', this.rs(this.shownTotal())]]);
  }
}
