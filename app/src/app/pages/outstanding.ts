import { Component, computed, inject } from '@angular/core';
import { AppBar } from '../ui';
import { Store } from '../core/store.service';
import { Matches } from '../core/matches.service';
import { reconcile } from '../core/reconcile';
import { ShareButtons } from '../core/share-buttons';
import { asOnText, downloadCsv, money, monthName } from '../core/utils';

/** What each flat owes, with the unpaid months named for the flats that are reconciled. */
@Component({
  selector: 'app-outstanding',
  imports: [AppBar, ShareButtons],
  template: `
    <app-bar title="Outstanding" [back]="true">
      <button type="button" class="round-btn" (click)="csv()" aria-label="Download CSV" title="Download CSV"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 11l5 5 5-5M5 20h14"/></svg></button>
      <app-share [csv]="shareRows" heading="Bill-wise outstanding" [period]="period()" />
    </app-bar>
    <div class="page">
      <p class="muted" style="margin:0 0 8px">Unpaid months are shown for reconciled flats.</p>
      <div class="card" style="padding-left:8px;padding-right:8px"><table class="tbl" style="width:100%">
        <thead><tr><th>Flat</th><th>Unpaid</th><th class="num">Due</th></tr></thead>
        <tbody>
          @for (x of rows(); track x.flatNo) {
            <tr><td style="vertical-align:top"><b>{{ x.flatNo }}</b><div class="muted" style="font-size:12px">{{ x.owner }}</div></td>
              <td style="vertical-align:top">{{ x.unpaid }}</td><td class="num" style="white-space:nowrap;vertical-align:top">{{ fmt(x.due) }}</td></tr>
          } @empty { <tr><td colspan="3" class="muted">No flat owes anything.</td></tr> }
          @if (rows().length) { <tr class="tot"><td colspan="2">Total</td><td class="num">{{ fmt(total()) }}</td></tr> }
        </tbody>
      </table></div>
    </div>
  `,
})
export class Outstanding {
  store = inject(Store);
  private matches = inject(Matches);
  fmt = money;

  rows = computed(() => this.store.flatsList().map(f => {
    const r = reconcile(this.store.lines(), f.flatNo, this.store.lastDay(), this.matches.all());
    const unpaid = !r.complete ? '' : r.bills.filter(b => b.matched < b.amount).map(b => {
      // a maintenance bill is named by its month; anything else by its own words
      const name = b.key.startsWith('demand|') ? monthName(b.date.slice(0, 7)) : b.narration;
      return b.matched ? `${name} (${money(b.amount - b.matched)})` : name;
    }).join(', ');
    return { flatNo: f.flatNo, owner: f.ownerName ?? '', unpaid, due: r.due };
  }).filter(x => x.due > 0));
  total = computed(() => this.rows().reduce((s, x) => s + x.due, 0));
  period = () => asOnText(this.store.lastDay());
  shareRows = () => this.csv();

  constructor() { this.matches.load(); }

  csv() {
    const f = (p: number) => (p / 100).toFixed(2);
    downloadCsv(`outstanding-${this.store.lastDay()}.csv`, [['Flat', 'Owner', 'Unpaid', 'Due'],
      ...this.rows().map(x => [x.flatNo, x.owner, x.unpaid, f(x.due)]), ['Total', '', '', f(this.total())]]);
  }
}
