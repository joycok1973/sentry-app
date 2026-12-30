import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { AppBar } from '../ui';
import { Store } from '../core/store.service';
import { ManualTxn } from '../core/models';
import { fyLabelOf, paiseToRupees, rupeesToPaise, todayIso, uuid } from '../core/utils';

@Component({
  selector: 'app-entry',
  imports: [AppBar, FormsModule],
  template: `
    <app-bar [title]="id() ? 'Edit entry' : 'Add income / expense'" [back]="true" />
    <div class="page">
      <div class="seg">
        <button [class.on]="type()==='income'" (click)="setType('income')">Income</button>
        <button [class.on]="type()==='expense'" (click)="setType('expense')">Expense</button>
      </div>
      <label class="f">Date<input type="date" [ngModel]="date()" (ngModelChange)="date.set($event)"></label>
      <label class="f">Narration<input [ngModel]="narration()" (ngModelChange)="narration.set($event)" placeholder="e.g. Guest room rent, Plumber"></label>
      <label class="f">Amount (₹)<input type="number" inputmode="decimal" step="0.01" [ngModel]="amount()" (ngModelChange)="amount.set($event)"></label>
      <div style="display:flex;gap:8px;align-items:flex-end">
        <div style="flex:1;min-width:0">
      <label class="f">Account head
        <select [ngModel]="ledger()" (ngModelChange)="ledger.set($event)">
          <option value="">Select…</option>
          @for (l of ledgers(); track l.id) { <option [value]="l.id">{{ l.name }}</option> }
        </select>
      </label>
        </div>
        @if (type()==='expense') {
          <button type="button" class="btn ghost" style="flex:none;width:46px;padding:0;margin-bottom:12px" [style.background]="vendor() ? 'var(--brand)' : null" [style.color]="vendor() ? '#fff' : null" (click)="askVendor.set(!askVendor())"
            [attr.aria-label]="vendor() ? 'Vendor: ' + store.vendorName(vendor()) : 'Link a vendor'" [title]="vendor() ? 'Vendor: ' + store.vendorName(vendor()) : 'Link a vendor'">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 9l1.5-5h15L21 9M3 9v1a3 3 0 006 0 3 3 0 006 0 3 3 0 006 0V9M3 9h18M5 13v7h14v-7M10 20v-4h4v4"/></svg>
          </button>
        }
      </div>
      @if (type()==='expense' && askVendor()) {
        <label class="f">Vendor
          <select [ngModel]="vendor()" (ngModelChange)="vendor.set($event)">
            <option value="">No vendor</option>
            @for (v of store.vendors(); track v.id) { <option [value]="v.id">{{ v.name }}</option> }
          </select>
        </label>
        @if (!store.vendors().length) { <p class="muted" style="margin-top:-6px">Add vendors first under More → Vendors.</p> }
      } @else if (type()==='expense' && vendor()) { <p class="muted" style="margin-top:-6px">Vendor: <b>{{ store.vendorName(vendor()) }}</b></p> }
      @if (isFlat()) {
        <label class="f">Flat no.
          <select [ngModel]="flat()" (ngModelChange)="flat.set($event)">
            <option value="">Select flat…</option>
            @for (f of store.flatsList(); track f.id) { <option [value]="f.flatNo">{{ f.flatNo }} — {{ f.ownerName }}</option> }
          </select>
        </label>
      }
      <p class="muted" style="margin-top:0">@if (type()==='expense') { Expenses entered here are paid from petty cash. Payments made from the bank come in through the bank statement. } @else { Income is received in the bank account. It is not added to petty cash. }</p>
      @if (error()) { <div class="banner err">{{ error() }}</div> }
      <div class="row-btns">
        <button class="btn" style="flex:1" [disabled]="!store.canEdit()" (click)="save()">Save</button>
        @if (id() && store.canEdit()) { <button class="btn danger" (click)="del()">Delete</button> }
      </div>
    </div>
  `,
})
export class Entry {
  store = inject(Store);
  private router = inject(Router);
  id = signal(''); type = signal<'income' | 'expense'>('expense'); date = signal(todayIso()); narration = signal('');
  amount = signal<number | null>(null); ledger = signal(''); flat = signal(''); mode = signal<'bank' | 'cash'>('cash'); error = signal('');
  vendor = signal(''); askVendor = signal(false);

  ledgers = computed(() => this.store.master()!.ledgers.filter(l => !l.deleted && l.active &&
    (this.type() === 'income' ? l.type === 'income' || l.isFlatLedger : l.type === 'expense')));
  isFlat = computed(() => !!this.store.ledgerMap().get(this.ledger())?.isFlatLedger);

  constructor() {
    const id = inject(ActivatedRoute).snapshot.queryParamMap.get('id');
    const m = id ? this.store.fy()!.manualTxns.find(x => x.id === id) : undefined;
    if (m) {
      this.id.set(m.id); this.type.set(m.type); this.date.set(m.date); this.narration.set(m.narration);
      this.amount.set(paiseToRupees(m.amount)); this.ledger.set(m.ledgerId); this.flat.set(m.flatNo ?? ''); this.mode.set(m.mode); this.vendor.set(m.vendorId ?? '');
    }
  }
  setType(t: 'income' | 'expense') { this.type.set(t); this.ledger.set(''); this.mode.set(t === 'income' ? 'bank' : 'cash'); }

  save() {
    const amt = rupeesToPaise(this.amount() ?? 0);
    if (!this.date() || !this.narration().trim() || amt <= 0 || !this.ledger()) { this.error.set('Fill date, narration, amount and account head'); return; }
    if (this.isFlat() && !this.flat()) { this.error.set('Select the flat'); return; }
    if (fyLabelOf(this.date(), this.store.cfg().fyStartMonth) !== this.store.fyLabel()) { this.error.set(`Date is outside financial year ${this.store.fyLabel()}`); return; }
    const rec: ManualTxn = {
      id: this.id() || uuid(), date: this.date(), narration: this.narration().trim(), amount: amt, type: this.type(),
      mode: this.type() === 'income' ? 'bank' : 'cash', ledgerId: this.ledger(), flatNo: this.isFlat() ? this.flat() : undefined,
      vendorId: this.type() === 'expense' && this.vendor() ? this.vendor() : undefined, rev: 0, updatedAt: '', updatedBy: '',
    };
    const old = this.store.fy()!.manualTxns.find(x => x.id === rec.id);
    if (old) rec.rev = old.rev;
    this.store.editFy('Manual ' + rec.type, d => this.store.upsert(d.manualTxns, rec));
    this.router.navigateByUrl('/txns');
  }
  del() { if (!confirm('Delete this entry?')) return; this.store.editFy('Delete manual entry', d => this.store.remove(d.manualTxns, this.id())); this.router.navigateByUrl('/txns'); }
}
