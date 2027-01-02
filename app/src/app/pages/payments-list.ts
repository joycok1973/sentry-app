import { Component, computed, input } from '@angular/core';
import { Payment } from '../core/statement';
import { dispDate, money } from '../core/utils';

/** Money received, one line for each payment as the bank shows it. */
@Component({
  selector: 'app-payments-list',
  template: `
    <div class="card" style="padding-left:8px;padding-right:8px"><table class="tbl" style="width:100%">
      <thead><tr><th>Bank entry</th><th class="num">Amount</th></tr></thead>
      <tbody>
        @for (p of rows(); track $index) {
          <tr><td style="overflow-wrap:anywhere;vertical-align:top"><div>{{ p.narration }}</div>
              <div class="muted" style="font-size:12px">{{ dd(p.date) }}@if (split(p)) { · {{ split(p) }} }</div>
              @if (p.reference && !p.narration.includes(p.reference)) { <div class="muted" style="font-size:12px">Ref: {{ p.reference }}</div> }</td>
            <td class="num" style="white-space:nowrap;vertical-align:top">{{ fmt(p.amount) }}</td></tr>
        } @empty { <tr><td colspan="2" class="muted">No payments in this year.</td></tr> }
      </tbody>
      @if (rows().length) { <tfoot><tr><td><b>Total paid</b></td><td class="num" style="white-space:nowrap"><b>{{ fmt(total()) }}</b></td></tr></tfoot> }
    </table></div>
  `,
})
export class PaymentsList {
  rows = input.required<Payment[]>();
  total = computed(() => this.rows().reduce((s, p) => s + p.amount, 0));
  fmt = money; dd = dispDate;
  /** Said only when the payment was shared: how much of it went to which flat. */
  split(p: Payment) {
    const shared = p.parts.length > 1 || p.parts[0]?.amount !== p.amount;
    return shared ? p.parts.map(x => `flat ${x.flat}: ${money(x.amount)}`).join(' · ') : '';
  }
}
