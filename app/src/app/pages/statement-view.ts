import { Component, EventEmitter, Input, Output, inject } from '@angular/core';
import { Store } from '../core/store.service';
import { Statement, StmtRow } from '../core/statement';
import { dispDate, money } from '../core/utils';

/** Ledger-style list: date, reference / narration, contra account, debit or credit, running balance. */
@Component({
  selector: 'app-statement-view',
  template: `
    <div class="list">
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
              <div class="s" [style.color]="r.pending ? 'var(--bad,#b91c1c)' : 'var(--ok,#0f766e)'"><b>{{ r.pending === 0 ? 'Paid' : r.pending < r.dr ? 'Part paid · pending ' + fmt(r.pending) : 'Pending' }}</b></div>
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
  `,
})
export class StatementView {
  store = inject(Store);
  @Input({ required: true }) st!: Statement;
  @Input() showFlat = false;
  @Output() rowClick = new EventEmitter<StmtRow>();
  fmt = money; dd = dispDate;
  bal = (n: number) => `${money(Math.abs(n))} ${n >= 0 ? 'Dr' : 'Cr'}`;
}
