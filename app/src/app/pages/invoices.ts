import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AppBar, Sheet } from '../ui';
import { Store } from '../core/store.service';
import { Attachment, Invoice } from '../core/models';
import { PreparedFile, prepareFile } from '../core/attach';
import { dispDate, money, paiseToRupees, rupeesToPaise, todayIso, uuid } from '../core/utils';

@Component({
  selector: 'app-invoices',
  imports: [AppBar, Sheet, FormsModule],
  template: `
    <app-bar title="Pending invoices" [back]="true">
      @if (store.canEdit()) { <button class="icon-btn" (click)="add()" aria-label="Add invoice">＋</button> }
    </app-bar>
    <div class="page">
      <div class="grid2" style="margin-bottom:12px">
        <div class="stat"><div class="k">Pending total</div><div class="v out">{{ fmt(pendingTotal()) }}</div></div>
        <div class="stat"><div class="k">Pending invoices</div><div class="v">{{ pendingCount() }}</div></div>
      </div>
      <div class="seg">
        @for (f of filters; track f.k) { <button [class.on]="filter()===f.k" (click)="filter.set(f.k)">{{ f.l }}</button> }
      </div>
      <input class="in searchbox" placeholder="Search vendor, reference, narration" [ngModel]="q()" (ngModelChange)="q.set($event)">
      <p class="muted" style="margin:0 0 8px;font-size:12.5px">A reminder list. Nothing is posted to the books until the bank payment is tagged as an expense.</p>
      <div class="list only-m">
        @for (i of rows(); track i.id) {
          <div class="item" (click)="view(i)">
            <span class="dot" [class.ok]="i.status==='paid'"></span>
            <div class="main">
              <div class="t">{{ i.vendor }}@if (i.reference) { <span class="muted"> · {{ i.reference }}</span> }</div>
              <div class="s">{{ dd(i.date) }}@if (i.narration) { · {{ i.narration }} }@if (i.attachments.length) { · 📎{{ i.attachments.length }} }</div>
            </div>
            <div class="amt" [class.out]="i.status==='pending'">{{ fmt(i.amount) }}</div>
          </div>
        } @empty { <div class="empty">No invoices here.</div> }
      </div>
    </div>

    <div class="page only-d" style="padding-top:0;overflow-x:auto">
      <table class="tbl">
        <thead><tr><th>Date</th><th>Vendor</th><th>Reference</th><th>Narration</th><th>Files</th><th>Status</th><th class="num">Amount</th></tr></thead>
        <tbody>
          @for (i of rows(); track i.id) {
            <tr class="click" (click)="view(i)">
              <td style="white-space:nowrap">{{ dd(i.date) }}</td><td><b>{{ i.vendor }}</b></td><td>{{ i.reference }}</td><td>{{ i.narration }}</td>
              <td>@if (i.attachments.length) { 📎{{ i.attachments.length }} }</td>
              <td [class.out]="i.status==='pending'">{{ i.status==='paid' ? 'Paid ' + (i.paidDate ? dd(i.paidDate) : '') : 'Pending' }}</td>
              <td class="num">{{ fmt(i.amount) }}</td>
            </tr>
          }
        </tbody>
        <tfoot><tr style="background:var(--bg)"><td colspan="6"><b>Total ({{ rows().length }})</b></td><td class="num"><b>{{ fmt(shownTotal()) }}</b></td></tr></tfoot>
      </table>
    </div>

    @if (mode()==='view' && cur(); as i) {
      <app-sheet (closed)="close()">
        <h2 style="font-size:17px">{{ i.vendor }}</h2>
        <p class="muted" style="margin:2px 0 10px">{{ dd(i.date) }}@if (i.reference) { · Ref {{ i.reference }} }</p>
        <div class="stat" style="margin-bottom:10px"><div class="k">Amount ({{ i.status }})</div><div class="v" [class.out]="i.status==='pending'">₹{{ fmt(i.amount) }}</div></div>
        @if (i.narration) { <p>{{ i.narration }}</p> }
        @if (i.status==='paid') { <div class="banner ok">Paid {{ i.paidDate ? dd(i.paidDate) : '' }}@if (i.paidNote) { · {{ i.paidNote }} }@if (i.paidTxnId) { · linked to a bank payment }</div> }
        @if (i.attachments.length) {
          <h3 style="font-size:13px;color:var(--muted);margin:10px 0 6px">ATTACHMENTS</h3>
          <div class="list">
            @for (a of i.attachments; track a.path) {
              <div class="item" (click)="open(a)"><div class="main"><div class="t">{{ a.type==='application/pdf' ? '📄' : '🖼️' }} {{ a.name }}</div><div class="s">{{ kb(a.size) }}</div></div>›</div>
            }
          </div>
        }
        @if (store.canEdit()) {
          <div class="row-btns" style="margin-top:12px">
            @if (i.status==='pending') { <button class="btn" style="flex:1" (click)="startPaid(i)">Mark paid</button> }
            @else { <button class="btn ghost" style="flex:1" (click)="store.reopenInvoice(i.id); close()">Reopen</button> }
            <button class="btn ghost" (click)="edit(i)">Edit</button>
            <button class="btn danger" (click)="del(i)">Delete</button>
          </div>
        }
      </app-sheet>
    }

    @if (mode()==='edit') {
      <app-sheet (closed)="close()">
        <h2 style="font-size:17px;margin-bottom:12px">{{ editId() ? 'Edit' : 'Add' }} invoice</h2>
        <label class="f">Vendor<input list="vendors" [ngModel]="vendor()" (ngModelChange)="vendor.set($event)" placeholder="e.g. Lift AMC company">
          <datalist id="vendors">@for (v of vendors(); track v) { <option [value]="v"></option> }</datalist></label>
        <label class="f">Invoice date<input type="date" [ngModel]="date()" (ngModelChange)="date.set($event)"></label>
        <label class="f">Reference (invoice no.)<input [ngModel]="reference()" (ngModelChange)="reference.set($event)"></label>
        <label class="f">Narration<input [ngModel]="narration()" (ngModelChange)="narration.set($event)" placeholder="e.g. Lift AMC yearly Apr 2026 - Mar 2027"></label>
        <label class="f">Total amount (₹)<input type="number" inputmode="decimal" step="0.01" [ngModel]="amount()" (ngModelChange)="amount.set($event)"></label>

        <div class="f">Attachments (PDF, scan or photo)
          @for (a of existing(); track a.path) {
            <div class="item" style="cursor:default;padding:8px 0"><div class="main"><div class="t">{{ a.name }}</div></div>
              <button class="btn small ghost" (click)="dropExisting(a)">Remove</button></div>
          }
          @for (f of files(); track $index) {
            <div class="item" style="cursor:default;padding:8px 0"><div class="main"><div class="t">{{ f.name }}</div><div class="s">{{ kb(f.size) }} · will upload on save</div></div>
              <button class="btn small ghost" (click)="dropNew($index)">Remove</button></div>
          }
          <label class="btn ghost small" style="margin-top:6px">＋ Add file or take photo
            <input type="file" hidden multiple accept="image/*,application/pdf" (change)="pick($event)"></label>
        </div>
        @if (err()) { <div class="banner err">{{ err() }}</div> }
        <button class="btn block" [disabled]="busy()" (click)="save()">@if (busy()) { <span class="spin"></span> Saving… } @else { Save }</button>
      </app-sheet>
    }

    @if (mode()==='paid' && cur(); as i) {
      <app-sheet (closed)="close()">
        <h2 style="font-size:17px;margin-bottom:12px">Mark as paid</h2>
        <p class="muted">{{ i.vendor }} · ₹{{ fmt(i.amount) }}</p>
        <label class="f">Payment date<input type="date" [ngModel]="paidDate()" (ngModelChange)="paidDate.set($event)"></label>
        <label class="f">Payment note (optional)<input [ngModel]="paidNote()" (ngModelChange)="paidNote.set($event)" placeholder="e.g. cheque no. / NEFT ref"></label>
        @if (candidates(i).length) {
          <label class="f">Link to a bank payment of the same amount (optional)
            <select [ngModel]="paidTxn()" (ngModelChange)="paidTxn.set($event)">
              <option value="">Not linked</option>
              @for (t of candidates(i); track t.id) { <option [value]="t.id">{{ dd(t.date) }} · {{ t.reference.slice(0, 40) }}</option> }
            </select></label>
        }
        <button class="btn block" (click)="confirmPaid(i)">Save</button>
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
  store = inject(Store);
  fmt = money; dd = dispDate;
  filters = [{ k: 'pending', l: 'Pending' }, { k: 'paid', l: 'Paid' }, { k: 'all', l: 'All' }];
  filter = signal('pending'); q = signal('');
  mode = signal<'none' | 'view' | 'edit' | 'paid' | 'file'>('none');
  cur = signal<Invoice | null>(null);

  // edit form
  editId = signal(''); vendor = signal(''); date = signal(todayIso()); reference = signal(''); narration = signal(''); amount = signal<number | null>(null);
  existing = signal<Attachment[]>([]); files = signal<PreparedFile[]>([]); err = signal(''); busy = signal(false);
  // paid form
  paidDate = signal(todayIso()); paidNote = signal(''); paidTxn = signal('');
  // file viewer
  fileName = signal(''); fileType = signal(''); fileUrl = signal(''); fileErr = signal('');

  vendors = computed(() => [...new Set(this.store.invoices().map(i => i.vendor))].sort());
  pendingTotal = computed(() => this.store.invoices().filter(i => i.status === 'pending').reduce((s, i) => s + i.amount, 0));
  shownTotal = computed(() => this.rows().reduce((s, i) => s + i.amount, 0));
  pendingCount = computed(() => this.store.invoices().filter(i => i.status === 'pending').length);
  rows = computed(() => {
    const q = this.q().trim().toLowerCase(), f = this.filter();
    return this.store.invoices().filter(i => (f === 'all' || i.status === f)
      && (!q || `${i.vendor} ${i.reference} ${i.narration}`.toLowerCase().includes(q)));
  });
  kb = (n: number) => n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';

  /** Bank payments (debits) of the same amount, newest first. */
  candidates(i: Invoice) {
    return this.store.fy()!.bankTxns.filter(t => !t.deleted && t.debit === i.amount).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 15).reverse();
  }

  view(i: Invoice) { this.cur.set(i); this.mode.set('view'); }
  close() { this.mode.set('none'); this.cur.set(null); this.err.set(''); this.files.set([]); }

  add() {
    this.editId.set(''); this.vendor.set(''); this.date.set(todayIso()); this.reference.set(''); this.narration.set('');
    this.amount.set(null); this.existing.set([]); this.files.set([]); this.err.set(''); this.cur.set(null); this.mode.set('edit');
  }
  edit(i: Invoice) {
    this.editId.set(i.id); this.vendor.set(i.vendor); this.date.set(i.date); this.reference.set(i.reference); this.narration.set(i.narration);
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
  dropExisting(a: Attachment) {
    const inv = this.cur();
    this.existing.update(l => l.filter(x => x.path !== a.path));
    if (inv) this.store.removeAttachment(inv, a.path);
  }

  async save() {
    const amt = rupeesToPaise(this.amount() ?? 0);
    if (!this.vendor().trim() || !this.date() || amt <= 0) { this.err.set('Enter vendor, date and the total amount'); return; }
    const old = this.editId() ? this.store.invoices().find(x => x.id === this.editId()) : undefined;
    const rec: Invoice = {
      id: this.editId() || uuid(), vendor: this.vendor().trim(), date: this.date(), reference: this.reference().trim(), narration: this.narration().trim(),
      amount: amt, status: old?.status ?? 'pending', paidDate: old?.paidDate, paidNote: old?.paidNote, paidTxnId: old?.paidTxnId,
      attachments: [...this.existing()], rev: old?.rev ?? 0, updatedAt: '', updatedBy: '',
    };
    this.busy.set(true); this.err.set('');
    try { await this.store.saveInvoice(rec, this.files()); this.close(); }
    catch (e) { this.err.set('Could not upload the attachment: ' + (e instanceof Error ? e.message : e) + '. Check your connection and try again.'); }
    finally { this.busy.set(false); }
  }
  del(i: Invoice) { if (confirm(`Delete the invoice from ${i.vendor}?`)) { this.store.removeInvoice(i.id); this.close(); } }

  startPaid(i: Invoice) { this.paidDate.set(todayIso()); this.paidNote.set(''); this.paidTxn.set(''); this.cur.set(i); this.mode.set('paid'); }
  confirmPaid(i: Invoice) { this.store.markInvoicePaid(i.id, this.paidDate(), this.paidNote().trim(), this.paidTxn() || undefined); this.close(); }

  async open(a: Attachment) {
    this.fileName.set(a.name); this.fileType.set(a.type); this.fileUrl.set(''); this.fileErr.set(''); this.mode.set('file');
    try { this.fileUrl.set(URL.createObjectURL(new Blob([await this.store.attachmentBlob(a.path)], { type: a.type }))); }
    catch (e) { this.fileErr.set(e instanceof Error ? e.message : 'Could not load the file'); }
  }
  closeFile() { if (this.fileUrl()) URL.revokeObjectURL(this.fileUrl()); this.mode.set('view'); }
}
