import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AppBar, Sheet } from '../ui';
import { Store } from '../core/store.service';
import { Attachment, Invoice } from '../core/models';
import { PreparedFile, prepareFile } from '../core/attach';
import { dispDate, money, paiseToRupees, rupeesToPaise, todayIso, uuid, downloadCsv } from '../core/utils';
import { ShareButtons } from '../core/share-buttons';

@Component({
  selector: 'app-invoices',
  imports: [AppBar, Sheet, FormsModule, RouterLink, ShareButtons],
  template: `
    <app-bar title="Invoices" [back]="true">
      <button type="button" class="round-btn" (click)="csv()" aria-label="Download CSV" title="Download CSV"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 11l5 5 5-5M5 20h14"/></svg></button>
      <app-share [csv]="shareRows" [heading]="'Invoices'" />
      @if (store.canEdit()) { <button class="round-btn" (click)="add()" aria-label="Add invoice"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></button> }
    </app-bar>
    <div class="page">
      <div class="grid2" style="margin-bottom:12px">
        <div class="stat"><div class="k">Invoice total</div><div class="v">{{ fmt(shownTotal()) }}</div></div>
        <a class="stat" routerLink="/vendor-statements"><div class="k">Balance to pay</div><div class="v">Statements ›</div></a>
      </div>
      <input class="in searchbox" placeholder="Search vendor, reference, narration" [ngModel]="q()" (ngModelChange)="q.set($event)">
      <p class="muted" style="margin:0 0 8px;font-size:12.5px">Invoices are not posted to the books. What is still to pay is on each vendor's statement.</p>
      <div class="list only-m">
        @for (i of rows(); track i.id) {
          <div class="item" (click)="view(i)">
            <div class="main">
              <div class="t">{{ nameOf(i) }}@if (i.reference) { <span class="muted"> · {{ i.reference }}</span> }</div>
              <div class="s">{{ dd(i.date) }}@if (i.narration) { · {{ i.narration }} }@if (i.attachments.length) { · 📎{{ i.attachments.length }} }</div>
            </div>
            <div class="amt">{{ fmt(i.amount) }}</div>
          </div>
        } @empty { <div class="empty">No invoices here.</div> }
      </div>
    </div>

    <div class="page only-d" style="padding-top:0;overflow-x:auto">
      <table class="tbl">
        <thead><tr><th>Date</th><th>Vendor</th><th>Reference</th><th>Narration</th><th>Files</th><th class="num">Amount</th></tr></thead>
        <tbody>
          @for (i of rows(); track i.id) {
            <tr class="click" (click)="view(i)">
              <td style="white-space:nowrap">{{ dd(i.date) }}</td><td><b>{{ nameOf(i) }}</b></td><td>{{ i.reference }}</td><td>{{ i.narration }}</td>
              <td>@if (i.attachments.length) { 📎{{ i.attachments.length }} }</td>
              <td class="num">{{ fmt(i.amount) }}</td>
            </tr>
          }
        </tbody>
        <tfoot><tr style="background:var(--bg)"><td colspan="5"><b>Total ({{ rows().length }})</b></td><td class="num"><b>{{ fmt(shownTotal()) }}</b></td></tr></tfoot>
      </table>
    </div>

    @if (mode()==='view' && cur(); as i) {
      <app-sheet (closed)="close()">
        <h2 style="font-size:17px">{{ nameOf(i) }}</h2>
        <p class="muted" style="margin:2px 0 10px">{{ dd(i.date) }}@if (i.reference) { · Ref {{ i.reference }} }</p>
        <div class="stat" style="margin-bottom:10px"><div class="k">Amount</div><div class="v">₹{{ fmt(i.amount) }}</div></div>
        @if (i.narration) { <p>{{ i.narration }}</p> }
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
        <h2 style="font-size:17px;margin-bottom:12px">{{ editId() ? 'Edit' : 'Add' }} invoice</h2>
        <label class="f">Vendor
          <select [ngModel]="vendor()" (ngModelChange)="vendor.set($event)">
            <option value="">Select…</option>
            @for (v of store.vendors(); track v.id) { <option [value]="v.id">{{ v.name }}</option> }
          </select></label>
        @if (!store.vendors().length) { <p class="muted" style="margin-top:-6px">Add vendors first: <a routerLink="/vendors">Vendors</a></p> }
        <label class="f">Invoice date<input type="date" [ngModel]="date()" (ngModelChange)="date.set($event)"></label>
        <label class="f">Reference (invoice no.)<input [ngModel]="reference()" (ngModelChange)="reference.set($event)"></label>
        <label class="f">Narration<input [ngModel]="narration()" (ngModelChange)="narration.set($event)" placeholder="e.g. Lift AMC yearly Apr 2026 - Mar 2027"></label>
        <label class="f">Total amount (₹)<input type="number" inputmode="decimal" step="0.01" [ngModel]="amount()" (ngModelChange)="amount.set($event)"></label>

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
  shareRows = () => this.csv();
  store = inject(Store);
  fmt = money; dd = dispDate;
  q = signal('');
  nameOf = (i: Invoice) => this.store.vendorName(i.vendorId) || i.vendor || '(no vendor)';
  mode = signal<'none' | 'view' | 'edit' | 'file'>('none');
  cur = signal<Invoice | null>(null);

  // edit form
  editId = signal(''); vendor = signal(''); date = signal(todayIso()); reference = signal(''); narration = signal(''); amount = signal<number | null>(null);
  existing = signal<Attachment[]>([]); files = signal<PreparedFile[]>([]); err = signal(''); busy = signal(false);
  // file viewer
  fileName = signal(''); fileType = signal(''); fileUrl = signal(''); fileErr = signal('');

  shownTotal = computed(() => this.rows().reduce((s, i) => s + i.amount, 0));
  rows = computed(() => {
    const q = this.q().trim().toLowerCase();
    return this.store.invoices().filter(i => !q || `${this.nameOf(i)} ${i.reference} ${i.narration}`.toLowerCase().includes(q));
  });
  kb = (n: number) => n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';

  /** Straight into the form; someone who cannot change the books gets a read-only view. */
  view(i: Invoice) { this.cur.set(i); if (this.store.canEdit()) this.edit(i); else this.mode.set('view'); }
  close() { this.mode.set('none'); this.cur.set(null); this.err.set(''); this.files.set([]); }

  add() {
    this.editId.set(''); this.vendor.set(''); this.date.set(todayIso()); this.reference.set(''); this.narration.set('');
    this.amount.set(null); this.existing.set([]); this.files.set([]); this.err.set(''); this.cur.set(null); this.mode.set('edit');
  }
  edit(i: Invoice) {
    this.editId.set(i.id); this.vendor.set(i.vendorId ?? ''); this.date.set(i.date); this.reference.set(i.reference); this.narration.set(i.narration);
    this.amount.set(paiseToRupees(i.amount)); this.existing.set([...i.attachments]); this.files.set([]); this.err.set(''); this.mode.set('edit');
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
  /** Takes effect when the invoice is saved. The file stays on the server, so History can still open it. */
  dropExisting(a: Attachment) { this.existing.update(l => l.filter(x => x.path !== a.path)); }

  async save() {
    const amt = rupeesToPaise(this.amount() ?? 0);
    if (!this.vendor() || !this.date() || amt <= 0) { this.err.set('Enter vendor, date and the total amount'); return; }
    const old = this.editId() ? this.store.invoices().find(x => x.id === this.editId()) : undefined;
    const rec: Invoice = {
      id: this.editId() || uuid(), vendorId: this.vendor(), vendor: this.store.vendorName(this.vendor()), date: this.date(), reference: this.reference().trim(), narration: this.narration().trim(),
      amount: amt, status: old?.status ?? 'pending', paidDate: old?.paidDate, paidNote: old?.paidNote, paidTxnId: old?.paidTxnId,
      attachments: [...this.existing()], rev: old?.rev ?? 0, updatedAt: '', updatedBy: '',
    };
    this.busy.set(true); this.err.set('');
    try { await this.store.saveInvoice(rec, this.files()); this.close(); }
    catch (e) { this.err.set('Could not upload the attachment: ' + (e instanceof Error ? e.message : e) + '. Check your connection and try again.'); }
    finally { this.busy.set(false); }
  }
  del(i: Invoice) { if (confirm(`Delete the invoice from ${this.nameOf(i)}?`)) { this.store.removeInvoice(i.id); this.close(); } }

  async open(a: Attachment) {
    this.fileName.set(a.name); this.fileType.set(a.type); this.fileUrl.set(''); this.fileErr.set(''); this.mode.set('file');
    try { this.fileUrl.set(URL.createObjectURL(new Blob([await this.store.attachmentBlob(a.path)], { type: a.type }))); }
    catch (e) { this.fileErr.set(e instanceof Error ? e.message : 'Could not load the file'); }
  }
  closeFile() { if (this.fileUrl()) URL.revokeObjectURL(this.fileUrl()); this.mode.set(this.store.canEdit() ? 'edit' : 'view'); }
  private rs = (p: number) => (p / 100).toFixed(2);
  csv() {
    downloadCsv('invoices.csv', [
      ['Date', 'Vendor', 'Reference', 'Narration', 'Attachments', 'Amount'],
      ...this.rows().map(i => [i.date, this.nameOf(i), i.reference, i.narration, i.attachments.map(a => a.name).join('; '), this.rs(i.amount)]),
      ['', 'Total', '', '', '', this.rs(this.shownTotal())]]);
  }
}
