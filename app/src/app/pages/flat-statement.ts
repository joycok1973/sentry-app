import { Component, input, model, output } from '@angular/core';
import { Payment, Statement, StmtRow } from '../core/statement';
import { downloadCsv, money } from '../core/utils';
import { PaymentsList } from './payments-list';
import { StatementView } from './statement-view';

/*
 * A flat's statement and payments. The one place they are laid out and written to a file, used by the flat statement
 * screen, by Reports, and by a flat owner's own login, so that what an owner sees is what the office sees.
 */
export type StatementTab = 'statement' | 'payments';

const flatsName = (flats: string[]) => (flats.length > 1 ? 'Flats ' : 'Flat ') + flats.join(', ');

/** The heading of what is shared or saved as PDF. */
export const flatStatementTitle = (flats: string[], tab: StatementTab) => `${flatsName(flats)} ${tab}`;

export function flatStatementCsv(tab: StatementTab, flats: string[], year: string, st: Statement, paid: Payment[]) {
  const f = (p: number) => (p / 100).toFixed(2), name = `${flats.join('-')}-${year}.csv`;
  if (tab === 'payments') {
    downloadCsv(`payments-${name}`, [
      ['Date', 'Reference', 'Bank entry', 'Amount'],
      ...paid.map(p => [p.date, p.reference, p.narration, f(p.amount)]),
      ['', '', 'Total paid', f(paid.reduce((t, p) => t + p.amount, 0))],
    ]);
    return;
  }
  const marked = st.rows.some(r => r.mark);
  const row = (cells: string[], status = '') => (marked ? [...cells.slice(0, 3), status, ...cells.slice(3)] : cells);
  downloadCsv(`flat-${name}`, [
    row(['Date', 'Reference', 'Narration', 'Debit', 'Credit', 'Balance (+Dr / -Cr)'], 'Status'),
    row(['', '', 'Opening balance b/f', '', '', f(st.opening)]),
    ...st.rows.map(r => row([r.date, r.reference, r.narration, f(r.dr), f(r.cr), f(r.run)], r.mark ? { paid: 'Paid', part: 'Part paid', pending: 'Pending' }[r.mark.status] : '')),
    row(['', '', 'Totals', f(st.totalDr), f(st.totalCr), f(st.closing)]),
  ]);
}

@Component({
  selector: 'app-flat-statement',
  imports: [StatementView, PaymentsList],
  template: `
    <div class="hero"><div class="k">{{ owner() || name() }}</div>
      <div class="v">₹{{ fmt(abs(st().closing)) }}</div>
      <div class="k">{{ st().closing > 0 ? 'outstanding' : st().closing < 0 ? 'advance' : 'nothing due' }}</div></div>
    <div class="seg" style="margin-bottom:12px">
      <button type="button" [class.on]="tab() === 'statement'" (click)="tab.set('statement')">Statement</button>
      <button type="button" [class.on]="tab() === 'payments'" (click)="tab.set('payments')">Payments</button>
    </div>
    <p class="muted" style="margin:0 0 8px">{{ tab() === 'payments' ? 'Payments received' : 'Statement of account' }} · MMC · {{ name() }} · {{ year() }}</p>
    @if (tab() === 'payments') { <app-payments-list [rows]="paid()" /> }
    @else { <app-statement-view [st]="st()" [names]="names()" [readonly]="readonly()" (rowClick)="rowClick.emit($event)" /> }
  `,
})
export class FlatStatement {
  st = input.required<Statement>();
  paid = input.required<Payment[]>();
  flats = input.required<string[]>();
  year = input.required<string>();
  owner = input('');
  /** Names of the other accounts, for a flat owner, who is sent those and not the books. */
  names = input<Record<string, string>>();
  readonly = input(false);
  tab = model<StatementTab>('statement');
  rowClick = output<StmtRow>();
  fmt = money; abs = Math.abs;
  name = () => flatsName(this.flats());
}
