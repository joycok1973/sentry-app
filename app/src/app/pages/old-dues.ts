import { Component, computed, inject, signal } from '@angular/core';
import { AppBar } from '../ui';
import { Store } from '../core/store.service';
import { money, paiseToRupees, rupeesToPaise } from '../core/utils';

/** One opening figure per flat: what it owed, or had paid in advance, at the start of the year. */
@Component({
  selector: 'app-old-dues',
  imports: [AppBar],
  template: `
    <app-bar title="Pending MMC (Opening)" [back]="true" />
    <div class="page">
      <div class="banner">Pending or advance MMC of each flat at the start of <b>{{ store.fyLabel() }}</b> ({{ store.range().from }}). Fill one of the two boxes for a flat.</div>
      @if (store.canEdit() && store.datedDues().length) {
        <div class="banner">{{ store.datedDues().length }} dated record(s) from before can be added up into one figure per flat.
          <div style="margin-top:8px"><button class="btn small" (click)="combine()">Combine into one figure</button></div></div>
      }
      @if (msg()) { <div class="banner ok">{{ msg() }}</div> }
      <div class="card">
        <table class="tbl"><thead><tr><th>Flat</th><th class="num">Pending ₹</th><th class="num">Advance ₹</th></tr></thead>
          <tbody>
            @for (r of rows(); track r.flat.id) {
              <tr><td><b>{{ r.flat.flatNo }}</b>@if (r.flat.ownerName) { <span class="muted"> · {{ r.flat.ownerName }}</span> }</td>
                <td><input #due class="in" style="min-height:38px;padding:4px 6px;text-align:right" type="number" inputmode="decimal" min="0" step="0.01" [disabled]="!store.canEdit()"
                  [attr.aria-label]="'Pending, flat ' + r.flat.flatNo" [value]="r.amount > 0 ? rupees(r.amount) : ''" (change)="set(r.flat.flatNo, due.value, 1)"></td>
                <td><input #adv class="in" style="min-height:38px;padding:4px 6px;text-align:right" type="number" inputmode="decimal" min="0" step="0.01" [disabled]="!store.canEdit()"
                  [attr.aria-label]="'Advance, flat ' + r.flat.flatNo" [value]="r.amount < 0 ? rupees(-r.amount) : ''" (change)="set(r.flat.flatNo, adv.value, -1)"></td></tr>
            }
          </tbody>
          <tfoot><tr style="background:var(--bg)"><td><b>Total</b></td><td class="num"><b>{{ fmt(totalDue()) }}</b></td><td class="num"><b>{{ fmt(totalAdv()) }}</b></td></tr></tfoot>
        </table>
      </div>
    </div>
  `,
})
export class OldDues {
  store = inject(Store);
  fmt = money; rupees = paiseToRupees;
  msg = signal('');
  rows = computed(() => this.store.flatsList().map(flat => ({ flat, amount: this.store.flatOpening(flat.flatNo) })));
  totalDue = computed(() => this.rows().reduce((s, r) => s + Math.max(0, r.amount), 0));
  totalAdv = computed(() => this.rows().reduce((s, r) => s + Math.max(0, -r.amount), 0));

  set(flatNo: string, value: string, sign: 1 | -1) {
    this.store.setFlatOpening(flatNo, sign * Math.abs(rupeesToPaise(value || 0)));
  }
  combine() {
    const flats = [...new Set(this.store.datedDues().map(d => d.flatNo))];
    if (!confirm(`Add up the dated records of ${flats.length} flat(s) into one figure each? Their dates, references and narrations will no longer show.`)) return;
    for (const no of flats) this.store.setFlatOpening(no, this.store.flatOpening(no));
    this.msg.set(`One figure set for ${flats.length} flat(s).`);
  }
}
