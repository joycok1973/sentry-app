import { Component, computed, inject, signal } from '@angular/core';
import { primaryBank } from '../core/ledger-engine';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { AppBar } from '../ui';
import { Store } from '../core/store.service';
import { ManualTxn } from '../core/models';
import { PartySelect, PartySplit, splitOk, SplitRow, toRows, toSplits } from '../core/party-select';
import { needsParty, offersKey, mayParty } from '../core/parties';
import { fyLabelOf, paiseToRupees, rupeesToPaise, todayIso, uuid } from '../core/utils';

@Component({
  selector: 'app-entry',
  imports: [AppBar, FormsModule, PartySelect, PartySplit],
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
        <select [ngModel]="ledger()" (ngModelChange)="setLedger($event)">
          <option value="">Select…</option>
          @for (l of ledgers(); track l.id) { <option [value]="l.id">{{ l.name }}</option> }
        </select>
      </label>
      @if (takesParty()) {
        @if (splitMode()) {
          <app-party-split [(rows)]="splits" [total]="paise()" [account]="ledger()" (single)="splitMode.set(false)" />
        } @else {
          <app-party-select [value]="party()" label="Party" [account]="ledger()" (picked)="party.set($event)" />
          @if (store.canEdit()) { <button type="button" class="btn small ghost" style="margin-bottom:12px" (click)="startSplit()">Split between several parties</button> }
        }
      } @else if (optionalParty()) {
        <app-party-select [value]="party()" label="Party (optional)" none="No party" [account]="ledger()" (picked)="party.set($event)" />
      }
      <p class="muted" style="margin-top:0">@if (type()==='expense') { Expenses entered here are paid from petty cash. Payments made from the bank come in through the bank statement. } @else { Income is received in the bank account. It is not added to petty cash. }</p>
      @if (error()) { <div class="banner err">{{ error() }}</div> }
      <div class="row-btns">
        @if (store.canEdit()) { <button class="btn" style="flex:1" (click)="save()">Save</button> }
        @if (id() && store.canEdit()) { <button class="btn danger" (click)="del()">Delete</button> }
      </div>
    </div>
  `,
})
export class Entry {
  store = inject(Store);
  private router = inject(Router);
  id = signal(''); type = signal<'income' | 'expense'>('expense'); date = signal(todayIso()); narration = signal('');
  amount = signal<number | null>(null); ledger = signal(''); mode = signal<'bank' | 'cash'>('cash'); error = signal('');
  party = signal(''); splitMode = signal(false); splits = signal<SplitRow[]>([]);
  private opened = { vendor: '', ledger: '' };
  takesParty = computed(() => needsParty(this.store.ledgerMap().get(this.ledger())));
  optionalParty = computed(() => mayParty(this.store.ledgerMap().get(this.ledger())));
  paise = () => rupeesToPaise(this.amount() ?? 0);
  /** Changing the account drops a party that the new one does not offer. */
  setLedger(id: string) {
    this.ledger.set(id);
    const l = this.store.ledgerMap().get(id);
    if (!needsParty(l) && !mayParty(l)) return;
    const vendors = this.store.vendors(), drop = (key: string) => !!key && !offersKey(l, key, vendors);
    if (drop(this.party())) this.party.set('');
    this.splits.update(rows => rows.map(r => drop(r.key) ? { ...r, key: '' } : r));
  }
  startSplit() { this.splitMode.set(true); this.splits.set([{ key: this.party(), amount: null }, { key: '', amount: null }]); }

  ledgers = computed(() => this.store.master()!.ledgers.filter(l => !l.deleted && l.active &&
    (this.type() === 'income' ? l.type === 'income' || l.isFlatLedger || l.party === 'receivable' : l.type === 'expense' || l.party === 'payable')));

  constructor() {
    const id = inject(ActivatedRoute).snapshot.queryParamMap.get('id');
    this.store.ensurePartyAccounts();
    const m = id ? this.store.fy()!.manualTxns.find(x => x.id === id) : undefined;
    if (m) {
      this.id.set(m.id); this.type.set(m.type); this.date.set(m.date); this.narration.set(m.narration);
      this.amount.set(paiseToRupees(m.amount)); this.ledger.set(m.ledgerId); this.mode.set(m.mode);
      this.party.set(m.vendorId ? 'v:' + m.vendorId : m.flatNo ? 'f:' + m.flatNo : '');
      this.splits.set(toRows(m.splits ?? [])); this.splitMode.set(!!m.splits?.length);
      this.opened = { vendor: m.vendorId ?? '', ledger: m.ledgerId };
    }
  }
  setType(t: 'income' | 'expense') { this.type.set(t); this.ledger.set(''); this.party.set(''); this.splitMode.set(false); this.mode.set(t === 'income' ? 'bank' : 'cash'); }

  save() {
    const amt = rupeesToPaise(this.amount() ?? 0);
    if (!this.date() || !this.narration().trim() || amt <= 0 || !this.ledger()) { this.error.set('Fill date, narration, amount and account head'); return; }
    const takes = this.takesParty(), split = takes && this.splitMode(), optional = this.optionalParty(), key = (takes && !split) || optional ? this.party() : '';
    if (split && !splitOk(this.splits(), amt)) { this.error.set('Choose the parties; their amounts must add up to the total'); return; }
    if (takes && !split && !key) { this.error.set('Choose the party'); return; }
    if (fyLabelOf(this.date(), this.store.cfg().fyStartMonth) !== this.store.fyLabel()) { this.error.set(`Date is outside financial year ${this.store.fyLabel()}`); return; }
    const rec: ManualTxn = {
      id: this.id() || uuid(), date: this.date(), narration: this.narration().trim(), amount: amt, type: this.type(),
      mode: this.type() === 'income' ? 'bank' : 'cash', ledgerId: this.ledger(), flatNo: key.startsWith('f:') ? key.slice(2) : undefined,
      // an older link to a party, on an account that takes none, stays until the account is changed
      vendorId: key.startsWith('v:') ? key.slice(2) : !takes && !optional && this.ledger() === this.opened.ledger ? this.opened.vendor || undefined : undefined,
      splits: split ? toSplits(this.splits()) : undefined, rev: 0, updatedAt: '', updatedBy: '',
    };
    const old = this.store.fy()!.manualTxns.find(x => x.id === rec.id);
    if (old) rec.rev = old.rev;
    if (rec.mode === 'bank') rec.bankLedgerId = old?.bankLedgerId || primaryBank(this.store.master()!);
    this.store.editFy('Manual ' + rec.type, d => this.store.upsert(d.manualTxns, rec));
    this.router.navigateByUrl('/txns');
  }
  del() { if (!confirm('Delete this entry?')) return; this.store.editFy('Delete manual entry', d => this.store.remove(d.manualTxns, this.id())); this.router.navigateByUrl('/txns'); }
}
