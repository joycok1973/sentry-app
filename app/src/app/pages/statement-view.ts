import { Component, EventEmitter, Input, Output, inject, signal } from '@angular/core';
import { Store } from '../core/store.service';
import { Statement, StmtRow } from '../core/statement';
import { dispDate, money } from '../core/utils';

/** Ledger-style list: date, reference / narration, contra account, debit or credit, running balance. */
@Component({
  selector: 'app-statement-view',
  styles: [`.sv-d { display: none; } @media (min-width: 760px), print { .sv-m { display: none; } .sv-d { display: block; } }`],
  template: `
    <!-- phone: compact list -->
    <div class="list sv-m">
      <div class="item" style="cursor:default;background:var(--bg)">
        <div class="main"><div class="t">Opening balance b/f</div></div>
        <div class="amt">{{ bal(st.opening) }}</div>
      </div>
      @for (r of st.rows; track $index) {
        <div class="item" (click)="rowClick.emit(r)">
          <div style="width:48px;flex:none" class="s">{{ dd(r.date) }}</div>
          <div class="main">
            <div class="t" style="white-space:normal">{{ r.narration || r.reference || '—' }}</div>
            @if (r.reference && r.reference !== r.narration) { <div class="s">Ref: {{ r.reference }}</div> }
            @if (r.pending !== undefined && r.dr > 0) {
              <div class="s" [style.color]="r.pending ? 'var(--bad,#b91c1c)' : 'var(--ok,#0f766e)'"><b>{{ status(r) }}</b></div>
            }
            <div class="s">@if (r.contraId) { {{ store.ledgerName(r.contraId) }} }@if (r.flatNo && showFlat) { · Flat {{ r.flatNo }} }</div>
          </div>
          <div style="text-align:right;flex:none">
            <div class="amt" [class.out]="r.dr>0" [class.in]="r.cr>0">{{ r.dr ? fmt(r.dr) + ' Dr' : fmt(r.cr) + ' Cr' }}</div>
            <div class="s">{{ bal(r.run) }}</div>
          </div>
        </div>
      } @empty {
        <div class="empty">No entries in this period.</div>
      }
      <div class="item" style="cursor:default;background:var(--bg)">
        <div class="main"><div class="t">Totals</div><div class="s">Debit {{ fmt(st.totalDr) }} · Credit {{ fmt(st.totalCr) }}</div></div>
        <div style="text-align:right"><div class="s">Closing balance</div><div class="amt">{{ bal(st.closing) }}</div></div>
      </div>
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
              <td>@if (r.contraId) { {{ store.ledgerName(r.contraId) }} }@if (r.flatNo && showFlat) { · Flat {{ r.flatNo }} }</td>
              @if (hasStatus()) { <td [style.color]="r.pending ? 'var(--bad,#b91c1c)' : 'var(--ok,#0f766e)'">{{ r.dr > 0 && r.pending !== undefined ? status(r) : '' }}</td> }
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
  @Output() rowClick = new EventEmitter<StmtRow>();
  fmt = money; dd = dispDate;
  picked = signal(-1);
  clickable = (r: StmtRow) => r.ref === 'bank' || r.ref === 'manual' || r.ref === 'flatdue';
  hasStatus = () => this.st.rows.some(r => r.pending !== undefined);
  status = (r: StmtRow) => (r.pending === 0 ? 'Paid' : (r.pending ?? 0) < r.dr ? 'Part paid · pending ' + money(r.pending ?? 0) : 'Pending');
  bal = (n: number) => `${money(Math.abs(n))} ${n >= 0 ? 'Dr' : 'Cr'}`;
}
