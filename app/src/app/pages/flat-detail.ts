import { Component, computed, inject } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { AppBar } from '../ui';
import { Store } from '../core/store.service';
import { dispDate, money } from '../core/utils';

@Component({
  selector: 'app-flat-detail',
  imports: [AppBar],
  template: `
    <app-bar [title]="'Flat ' + no" [back]="true" />
    <div class="page">
      @if (flat(); as f) {
        <div class="hero"><div class="k">{{ f.ownerName }}@if (f.tenantName) { · tenant {{ f.tenantName }} }</div>
          <div class="v">₹{{ fmt(balance()) }}</div><div class="k">{{ balance() > 0 ? 'outstanding' : balance() < 0 ? 'advance' : 'nothing due' }}</div></div>
      }
      <div class="list">
        @for (l of rows(); track $index) {
          <div class="item" style="cursor:default">
            <div class="main"><div class="t">{{ l.narration }}</div><div class="s">{{ dd(l.date) }} · {{ l.ref }}</div></div>
            <div style="text-align:right">
              <div class="amt" [class.out]="l.dr>0" [class.in]="l.cr>0">{{ l.dr ? '+' + fmt(l.dr) : '−' + fmt(l.cr) }}</div>
              <div class="s">bal {{ fmt(l.run) }}</div>
            </div>
          </div>
        } @empty { <div class="empty">No entries for this flat in {{ store.fyLabel() }}.</div> }
      </div>
    </div>
  `,
})
export class FlatDetail {
  store = inject(Store);
  no = inject(ActivatedRoute).snapshot.paramMap.get('no')!;
  fmt = money; dd = dispDate;
  flat = computed(() => this.store.master()!.flats.find(f => f.flatNo === this.no && !f.deleted));
  rows = computed(() => {
    let run = 0;
    return this.store.flatLedgerLines(this.no).slice().sort((a, b) => a.date.localeCompare(b.date) || (a.ref === 'opening' ? -1 : 0))
      .map(l => ({ ...l, run: (run += l.dr - l.cr) }));
  });
  balance = computed(() => this.rows().at(-1)?.run ?? 0);
}
