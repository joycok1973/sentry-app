import { Component, computed, inject, input, model, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Split } from './models';
import { allows, showsOf, subTypeOf, typeOf } from './parties';
import { Store } from './store.service';
import { money, paiseToRupees, rupeesToPaise } from './utils';

/** One list of everyone, narrowed only if the account says so. The value is "v:id" or "f:flatNo". */
@Component({
  selector: 'app-party-select',
  template: `
    <label class="f">{{ label() }}
      <select (change)="picked.emit($any($event.target).value)">
        <option value="" [selected]="!value()">{{ none() }}</option>
        @for (g of groups(); track g.label) {
          <optgroup [label]="g.label">@for (p of g.items; track p.key) { <option [value]="p.key" [selected]="p.key === value()">{{ p.name }}</option> }</optgroup>
        }
      </select>
    </label>`,
})
export class PartySelect {
  private store = inject(Store);
  value = input(''); label = input('Party'); none = input('Select…');
  /** The account the entry is in; it decides who is offered and who comes first. */
  account = input('');
  picked = output<string>();

  groups = computed(() => {
    const ledger = this.store.ledgerMap().get(this.account()), rule = showsOf(ledger), value = this.value();
    // whoever is already chosen stays listed, even if the account no longer offers them
    const flats = this.store.flatsList().filter(f => allows(rule, 'receivable', 'Flat') || 'f:' + f.flatNo === value)
      .map(f => ({ key: 'f:' + f.flatNo, name: f.flatNo + (f.ownerName ? ' — ' + f.ownerName : '') }));
    const others = (type: 'receivable' | 'payable') => this.store.vendors()
      .filter(v => typeOf(v) === type && (allows(rule, type, subTypeOf(v)) || 'v:' + v.id === value))
      .map(v => ({ key: 'v:' + v.id, name: v.name + (subTypeOf(v) === 'Other' ? '' : ` (${subTypeOf(v)})`) }));
    const payable = { label: 'Payable', items: others('payable') }, receivable = { label: 'Receivable', items: others('receivable') }, flat = { label: 'Flats', items: flats };
    return (ledger?.party === 'payable' || ledger?.type === 'expense' ? [payable, receivable, flat] : [flat, receivable, payable]).filter(g => g.items.length);
  });
}

export interface SplitRow { key: string; amount: number | null; }
export const toSplits = (rows: SplitRow[]): Split[] => rows.map(r => ({
  vendorId: r.key.startsWith('v:') ? r.key.slice(2) : undefined, flatNo: r.key.startsWith('f:') ? r.key.slice(2) : undefined,
  amount: rupeesToPaise(Number(r.amount) || 0),
}));
export const toRows = (splits: Split[]): SplitRow[] => splits.map(s => ({ key: s.vendorId ? 'v:' + s.vendorId : 'f:' + s.flatNo, amount: paiseToRupees(s.amount) }));
/** At least two different parties, each with an amount, adding up to the entry. */
export const splitOk = (rows: SplitRow[], total: number) => rows.length >= 2 && rows.every(r => r.key && (Number(r.amount) || 0) > 0)
  && new Set(rows.map(r => r.key)).size === rows.length && toSplits(rows).reduce((s, x) => s + x.amount, 0) === total;

/** One entry shared between several parties. */
@Component({
  selector: 'app-party-split',
  imports: [FormsModule, PartySelect],
  template: `
    <div class="f">Split between parties (total ₹{{ fmt(total()) }})
      @for (r of rows(); track $index) {
        <div class="row-btns" style="margin-bottom:6px;align-items:center">
          <app-party-select style="flex:1;min-width:0" label="" none="Party…" [account]="account()" [value]="r.key" (picked)="set($index, { key: $event })" />
          <input type="number" inputmode="decimal" step="0.01" style="width:120px" placeholder="₹ amount" [ngModel]="r.amount" (ngModelChange)="set($index, { amount: $event })">
          <button type="button" class="btn small ghost" (click)="drop($index)" aria-label="Remove">✕</button>
        </div>
      }
      <div class="row-btns">
        <button type="button" class="btn small ghost" (click)="add()">＋ Add party</button>
        <button type="button" class="btn small ghost" (click)="even()">Divide equally</button>
        <button type="button" class="btn small ghost" (click)="single.emit()">Single party</button>
      </div>
      <p [class]="left() === 0 ? 'muted' : 'out'" style="margin:6px 0 0">{{ left() === 0 ? 'Fully allocated ✓' : (left() > 0 ? '₹' + fmt(left()) + ' left to allocate' : '₹' + fmt(-left()) + ' over') }}</p>
    </div>`,
})
export class PartySplit {
  rows = model<SplitRow[]>([]);
  total = input(0); account = input('');
  single = output<void>();
  fmt = money;
  left = computed(() => this.total() - toSplits(this.rows()).reduce((s, x) => s + x.amount, 0));
  set(i: number, part: Partial<SplitRow>) { this.rows.update(a => a.map((r, n) => n === i ? { ...r, ...part } : r)); }
  drop(i: number) { this.rows.update(a => a.filter((_, n) => n !== i)); }
  add() { this.rows.update(a => [...a, { key: '', amount: paiseToRupees(Math.max(0, this.left())) || null }]); }
  even() {
    const n = this.rows().length, total = this.total(); if (!n) return;
    const base = Math.floor(total / n);
    this.rows.update(a => a.map((r, i) => ({ ...r, amount: paiseToRupees(i === n - 1 ? total - base * (n - 1) : base) })));
  }
}
