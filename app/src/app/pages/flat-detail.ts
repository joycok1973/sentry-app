import { Component, computed, inject } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AppBar } from '../ui';
import { Store } from '../core/store.service';
import { buildStatement, markPending, pendingBreakdown } from '../core/statement';
import { downloadCsv, money } from '../core/utils';
import { StatementView } from './statement-view';
import { ShareButtons } from '../core/share-buttons';

@Component({
  selector: 'app-flat-detail',
  imports: [AppBar, RouterLink, StatementView, ShareButtons],
  template: `
    <app-bar [title]="'Flat ' + no" [back]="true">
      <button type="button" class="round-btn" (click)="csv()" aria-label="Download CSV" title="Download CSV"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 11l5 5 5-5M5 20h14"/></svg></button>
      <button type="button" class="round-btn" (click)="print()" aria-label="Print" title="Print"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 9V4h10v5M7 18H4v-7a2 2 0 012-2h12a2 2 0 012 2v7h-3M7 14h10v6H7z"/></svg></button>
      <app-share [csv]="shareRows" [heading]="'Flat ' + no + ' statement'" />
    </app-bar>
    <div class="page">
      @if (flat(); as f) {
        <div class="hero"><div class="k">{{ f.ownerName || 'Flat ' + f.flatNo }}@if (f.tenantName) { · tenant {{ f.tenantName }} }</div>
          <div class="v">₹{{ fmt(abs(st().closing)) }}</div>
          <div class="k">{{ st().closing > 0 ? 'outstanding · ' + pend().items.length + ' pending ' + (pend().items.length === 1 ? 'record' : 'records') : st().closing < 0 ? 'advance' : 'nothing due' }}</div></div>
      }
      <div class="row-btns" style="margin-bottom:12px">
        @if (store.canEdit()) { <a class="btn small ghost" routerLink="/opening" [queryParams]="{ account: 'MAINT_RECV', party: 'f:' + no }">Opening balance</a> }
        <a class="btn small ghost" [routerLink]="['/reports']" [queryParams]="{ tab: 'ledger', ledger: 'MAINT_RECV', flat: no }">Custom period</a>
      </div>
      <p class="muted" style="margin:0 0 8px">Statement of account · MMC · {{ store.fyLabel() }}</p>
      <app-statement-view [st]="st()" />
    </div>

  `,
})
export class FlatDetail {
  shareRows = () => this.csv();
  store = inject(Store);
  no = inject(ActivatedRoute).snapshot.paramMap.get('no')!;
  fmt = money; abs = Math.abs;
  flat = computed(() => this.store.master()!.flats.find(f => f.flatNo === this.no && !f.deleted));
  st = computed(() => markPending(buildStatement(this.store.lines(), 'MAINT_RECV', '0000-01-01', this.store.range().to, this.no), this.store.lines(), this.no, this.store.range().to));

  pend = computed(() => pendingBreakdown(this.store.lines(), this.no, this.store.range().to));
  print() { window.print(); }
  csv() {
    const f = (p: number) => (p / 100).toFixed(2), s = this.st();
    downloadCsv(`flat-${this.no}-${this.store.fyLabel()}.csv`, [
      ['Date', 'Reference', 'Narration', 'Debit', 'Credit', 'Balance (+Dr / -Cr)'],
      ['', '', 'Opening balance b/f', '', '', f(s.opening)],
      ...s.rows.map(r => [r.date, r.reference, r.narration, f(r.dr), f(r.cr), f(r.run)]),
      ['', '', 'Totals', f(s.totalDr), f(s.totalCr), f(s.closing)],
    ]);
  }
}
