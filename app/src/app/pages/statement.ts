import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { AppBar } from '../ui';
import { Store } from '../core/store.service';
import { buildStatement } from '../core/statement';
import { downloadCsv, monthEnd, monthName } from '../core/utils';
import { StatementView } from './statement-view';

@Component({
  selector: 'app-statement',
  imports: [AppBar, FormsModule, StatementView],
  template: `
    <app-bar title="Account statement" [back]="true">
      <button class="icon-btn" (click)="csv()" aria-label="Download CSV">⇩</button>
      <button class="icon-btn" (click)="print()" aria-label="Print">🖶</button>
    </app-bar>
    <div class="page">
      <label class="f">Account
        <select [ngModel]="ledger()" (ngModelChange)="ledger.set($event); flat.set('')">
          @for (g of groups(); track g.label) {
            <optgroup [label]="g.label">@for (l of g.items; track l.id) { <option [value]="l.id">{{ l.name }}</option> }</optgroup>
          }
        </select>
      </label>
      @if (isFlatLedger()) {
        <label class="f">Flat
          <select [ngModel]="flat()" (ngModelChange)="flat.set($event)">
            <option value="">All flats</option>
            @for (f of store.flatsList(); track f.id) { <option [value]="f.flatNo">{{ f.flatNo }}@if (f.ownerName) { — {{ f.ownerName }} }</option> }
          </select>
        </label>
      }
      <div class="row-btns" style="margin-bottom:12px">
        <select class="in" style="flex:1" [ngModel]="from()" (ngModelChange)="from.set($event)">
          <option value="">From FY start</option>
          @for (m of store.months(); track m) { <option [value]="m">From {{ mn(m) }}</option> }
        </select>
        <select class="in" style="flex:1" [ngModel]="to()" (ngModelChange)="to.set($event)">
          <option value="">To FY end</option>
          @for (m of store.months(); track m) { <option [value]="m">To {{ mn(m) }}</option> }
        </select>
      </div>
      <p class="muted" style="margin:0 0 8px">{{ store.cfg().appTitle }} · {{ store.ledgerName(ledger()) }}@if (flat()) { · Flat {{ flat() }} } · {{ store.fyLabel() }}</p>
      <app-statement-view [st]="st()" [showFlat]="isFlatLedger() && !flat()" />
    </div>
  `,
})
export class Statement {
  store = inject(Store);
  mn = monthName;
  ledger = signal('BANK'); flat = signal(''); from = signal(''); to = signal('');

  constructor() {
    const q = inject(ActivatedRoute).snapshot.queryParamMap;
    if (q.get('ledger')) this.ledger.set(q.get('ledger')!);
    if (q.get('flat')) this.flat.set(q.get('flat')!);
  }

  groups = computed(() => {
    const names: Record<string, string> = { asset: 'Assets', liability: 'Liabilities', fund: 'Funds', income: 'Income', expense: 'Expenses' };
    const ls = this.store.master()!.ledgers.filter(l => !l.deleted);
    return ['asset', 'liability', 'fund', 'income', 'expense'].map(t => ({ label: names[t], items: ls.filter(l => l.type === t) })).filter(g => g.items.length);
  });
  isFlatLedger = computed(() => !!this.store.ledgerMap().get(this.ledger())?.isFlatLedger);
  private range = computed(() => ({
    from: this.from() ? this.from() + '-01' : this.store.range().from,
    to: this.to() ? monthEnd(this.to()) : this.store.range().to,
  }));
  st = computed(() => buildStatement(this.store.lines(), this.ledger(), this.range().from, this.range().to, this.flat() || undefined));

  print() { window.print(); }
  csv() {
    const f = (p: number) => (p / 100).toFixed(2), s = this.st();
    downloadCsv(`statement-${this.ledger()}${this.flat() ? '-' + this.flat() : ''}-${this.store.fyLabel()}.csv`, [
      ['Date', 'Reference', 'Narration', 'Contra account', 'Flat', 'Debit', 'Credit', 'Balance (+Dr / -Cr)'],
      ['', '', 'Opening balance b/f', '', '', '', '', f(s.opening)],
      ...s.rows.map(r => [r.date, r.reference, r.narration, this.store.ledgerName(r.contraId), r.flatNo ?? '', f(r.dr), f(r.cr), f(r.run)]),
      ['', '', 'Totals', '', '', f(s.totalDr), f(s.totalCr), f(s.closing)],
    ]);
  }
}
