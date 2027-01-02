import { Component, EventEmitter, Input, Output, inject, signal } from '@angular/core';
import { Store } from '../core/store.service';
import { Statement, StmtRow } from '../core/statement';
import { dispDate, money } from '../core/utils';

/** Ledger-style list: date, reference / narration, contra account, debit or credit, running balance. */
@Component({
  selector: 'app-statement-view',
  styles: [`.sv-d { display: none; } @media (min-width: 760px), print { .sv-m { display: none; } .sv-d { display: block; } }`],
  template: `
    <!-- phone: three columns, the balance under the amount -->
    <div class="card sv-m">
      <table class="tbl">
        <thead><tr><th>Date</th><th>Particulars</th><th class="num">Amount</th></tr></thead>
        <tbody>
          <tr class="grp"><td colspan="2">Opening balance b/f</td><td class="num">{{ bal(st.opening) }}</td></tr>
          @for (r of st.rows; track $index) {
            <tr [class.sel]="picked() === $index" (click)="picked.set($index); rowClick.emit(r)">
              <td style="white-space:nowrap" class="muted">{{ dd(r.date) }}</td>
              <td style="word-break:break-word">
                {{ r.narration || r.reference || '—' }}
                @if (r.reference && r.reference !== r.narration) { <div class="muted">Ref: {{ r.reference }}</div> }
                @if (r.mark; as m) { <div [style.color]="colour(m.status)"><b>{{ status(r) }}</b></div> }
                <div class="muted">@if (r.contraId) { {{ account(r.contraId) }} }@if (r.flatNo && showFlat) { · Flat {{ r.flatNo }} }</div>
              </td>
              <td class="num"><b [class.out]="r.dr>0" [class.in]="r.cr>0">{{ r.dr ? fmt(r.dr) + ' Dr' : fmt(r.cr) + ' Cr' }}</b><div class="muted">{{ bal(r.run) }}</div></td>
            </tr>
          } @empty {
            <tr><td colspan="3" class="muted" style="text-align:center">No entries in this period.</td></tr>
          }
          <tr class="tot"><td colspan="2">Totals<div class="muted">Debit {{ fmt(st.totalDr) }} · Credit {{ fmt(st.totalCr) }}</div></td>
            <td class="num"><div class="muted">Closing balance</div>{{ bal(st.closing) }}</td></tr>
        </tbody>
      </table>
    </div>

    <!-- wide screen / print: ledger table with separate Debit and Credit columns -->
    <div class="sv-d" style="overflow-x:auto">
      <table class="tbl">
        <thead><tr><th>Date</th><th>Reference</th><th>Narration</th><th>Account</th>@if (hasStatus()) { <th>Status</th> }<th class="num">Debit</th><th class="num">Credit</th><th class="num">Balance</th></tr></thead>
        <tbody>
          <tr style="background:var(--bg)"><td [attr.colspan]="hasStatus() ? 5 : 4"><b>Opening balance b/f</b></td><td></td><td></td><td class="num"><b>{{ bal(st.opening) }}</b></td></tr>
          @for (r of st.rows; track $index) {
            <tr [class.sel]="picked() === $index" (click)="picked.set($index)">
              <td style="white-space:nowrap">{{ dd(r.date) }}</td>
              <td style="word-break:break-word">{{ r.reference }}</td>
              <td [class.acct]="clickable(r)" [title]="clickable(r) ? 'Open entry' : ''" (click)="$event.stopPropagation(); picked.set($index); clickable(r) && rowClick.emit(r)">{{ r.narration }}@if (clickable(r)) { › }</td>
              <td>@if (r.contraId) { {{ account(r.contraId) }} }@if (r.flatNo && showFlat) { · Flat {{ r.flatNo }} }</td>
              @if (hasStatus()) { <td [style.color]="colour(r.mark?.status)">{{ status(r) }}</td> }
              <td class="num">{{ r.dr ? fmt(r.dr) : '' }}</td>
              <td class="num">{{ r.cr ? fmt(r.cr) : '' }}</td>
              <td class="num">{{ bal(r.run) }}</td>
            </tr>
          } @empty {
            <tr><td [attr.colspan]="hasStatus() ? 8 : 7" class="muted" style="text-align:center">No entries in this period.</td></tr>
          }
        </tbody>
        <tfoot><tr style="background:var(--bg)"><td [attr.colspan]="hasStatus() ? 5 : 4"><b>Totals</b></td><td class="num"><b>{{ fmt(st.totalDr) }}</b></td><td class="num"><b>{{ fmt(st.totalCr) }}</b></td><td class="num"><b>{{ bal(st.closing) }}</b></td></tr></tfoot>
      </table>
    </div>
  `,
})
export class StatementView {
  store = inject(Store);
  @Input({ required: true }) st!: Statement;
  @Input() showFlat = false;
  /** Names of the other accounts, for a flat owner, who is sent those and not the books. */
  @Input() names?: Record<string, string>;
  /** Nothing opens from a row. */
  @Input() readonly = false;
  account = (id: string) => (this.names ? this.names[id] ?? '' : this.store.ledgerName(id));
  @Output() rowClick = new EventEmitter<StmtRow>();
  fmt = money; dd = dispDate;
  picked = signal(-1);
  clickable = (r: StmtRow) => !this.readonly && (r.ref === 'bank' || r.ref === 'manual' || r.ref === 'flatdue' || r.ref === 'bill');
  hasStatus = () => this.st.rows.some(r => !!r.mark);
  status = (r: StmtRow) => (r.mark ? ({ paid: 'Paid', part: 'Part paid', pending: 'Pending' })[r.mark.status] + (r.mark.note ? ' · ' + r.mark.note : '') : '');
  colour = (s?: string) => (s === 'paid' ? 'var(--ok,#0f766e)' : 'var(--bad,#b91c1c)');
  bal = (n: number) => `${money(Math.abs(n))} ${n >= 0 ? 'Dr' : 'Cr'}`;
}
