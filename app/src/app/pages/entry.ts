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
      <label class="f">Account head
        <select [ngModel]="ledger()" (ngModelChange)="ledger.set($event)">
          <option value="">Select…</option>
          @for (l of ledgers(); track l.id) { <option [value]="l.id">{{ l.name }}</option> }
        </select>
      </label>
      @if (isFlat()) {
        <label class="f">Flat no.
          <select [ngModel]="flat()" (ngModelChange)="flat.set($event)">
            <option value="">Select flat…</option>
            @for (f of store.flatsList(); track f.id) { <option [value]="f.flatNo">{{ f.flatNo }} — {{ f.ownerName }}</option> }
          </select>
        </label>
      }
      @if (type()==='expense') {
        <div class="seg">
          <button [class.on]="mode()==='bank'" (click)="mode.set('bank')">Paid from bank</button>
          <button [class.on]="mode()==='cash'" (click)="mode.set('cash')">Paid from petty cash</button>
        </div>
      } @else {
        <p class="muted" style="margin-top:0">Income is received in the bank account. It is not added to petty cash.</p>
      }
      @if (error()) { <div class="banner err">{{ error() }}</div> }
      <div class="row-btns">
        <button class="btn" style="flex:1" [disabled]="!store.canEdit()" (click)="save()">Save</button>
        @if (id()) { <button class="btn danger" (click)="del()">Delete</button> }
      </div>
    </div>
  `,
})
export class Entry {
  store = inject(Store);
  private router = inject(Router);
  id = signal(''); type = signal<'income' | 'expense'>('expense'); date = signal(todayIso()); narration = signal('');
  amount = signal<number | null>(null); ledger = signal(''); flat = signal(''); mode = signal<'bank' | 'cash'>('cash'); error = signal('');

  ledgers = computed(() => this.store.master()!.ledgers.filter(l => !l.deleted && l.active &&
    (this.type() === 'income' ? l.type === 'income' || l.isFlatLedger : l.type === 'expense')));
  isFlat = computed(() => !!this.store.ledgerMap().get(this.ledger())?.isFlatLedger);

  constructor() {
    const id = inject(ActivatedRoute).snapshot.queryParamMap.get('id');
    const m = id ? this.store.fy()!.manualTxns.find(x => x.id === id) : undefined;
    if (m) {
      this.id.set(m.id); this.type.set(m.type); this.date.set(m.date); this.narration.set(m.narration);
      this.amount.set(paiseToRupees(m.amount)); this.ledger.set(m.ledgerId); this.flat.set(m.flatNo ?? ''); this.mode.set(m.mode);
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
      mode: this.type() === 'income' ? 'bank' : this.mode(), ledgerId: this.ledger(), flatNo: this.isFlat() ? this.flat() : undefined, rev: 0, updatedAt: '', updatedBy: '',
    };
    const old = this.store.fy()!.manualTxns.find(x => x.id === rec.id);
    if (old) rec.rev = old.rev;
    this.store.editFy('Manual ' + rec.type, d => this.store.upsert(d.manualTxns, rec));
    this.router.navigateByUrl('/txns');
  }
  del() { this.store.editFy('Delete manual entry', d => this.store.remove(d.manualTxns, this.id())); this.router.navigateByUrl('/txns'); }
}
