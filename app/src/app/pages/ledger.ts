import { Component, computed, inject, model, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Store } from '../core/store.service';
import { buildStatement, StmtRow } from '../core/statement';
import { downloadCsv, monthEnd, monthName } from '../core/utils';
import { StatementView } from './statement-view';

@Component({
  selector: 'app-ledger',
  imports: [FormsModule, StatementView],
  template: `
    <div>
      <div class="row-btns" style="justify-content:flex-end;margin-bottom:8px">
        <button class="btn small ghost" (click)="csv()">⇩ CSV</button>
        <button class="btn small ghost" (click)="print()">🖶 Print</button>
      </div>
      <label class="f">Account
        <select [ngModel]="ledger()" (ngModelChange)="ledger.set($event); flat.set(''); from.set(''); to.set('')">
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
      <app-statement-view [st]="st()" [showFlat]="isFlatLedger() && !flat()" (rowClick)="entry.emit($event)" />
    </div>
  `,
})
export class Ledger {
  store = inject(Store);
  mn = monthName;
  ledger = model('BANK'); flat = model(''); from = model(''); to = model('');
  entry = output<StmtRow>();

  groups = computed(() => {
    const names: Record<string, string> = { asset: 'Assets', liability: 'Liabilities', fund: 'Funds', income: 'Income', expense: 'Expenses' };
    const ls = this.store.master()!.ledgers.filter(l => !l.deleted);
    return ['asset', 'liability', 'fund', 'income', 'expense'].map(t => ({ label: names[t], items: ls.filter(l => l.type === t) })).filter(g => g.items.length);
  });
  isFlatLedger = computed(() => !!this.store.ledgerMap().get(this.ledger())?.isFlatLedger);
  private range = computed(() => ({
    // MMC dues entered with an earlier date are shown as rows, not folded into the opening balance
    from: this.from() ? this.from() + '-01' : this.ledger() === 'MAINT_RECV' ? '0000-01-01' : this.store.range().from,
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
