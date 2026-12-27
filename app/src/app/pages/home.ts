import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AppBar } from '../ui';
import { Store } from '../core/store.service';
import { flatOutstanding, incomeExpenditure } from '../core/ledger-engine';
import { money, monthEnd, todayIso } from '../core/utils';

@Component({
  selector: 'app-home',
  imports: [AppBar, RouterLink],
  template: `
    <app-bar [title]="store.cfg().tenantName + ' · FY ' + store.fyLabel()" />
    <div class="page">
      <div class="hero">
        <div class="k">Bank balance</div>
        <div class="v">₹{{ fmt(bank()) }}</div>
        <div class="k" style="margin-top:6px">Petty cash ₹{{ fmt(cash()) }}</div>
      </div>

      @if (untagged() > 0) {
        <a class="banner" routerLink="/txns" [queryParams]="{ f: 'untagged' }" style="display:block">
          <b>{{ untagged() }}</b> bank entries need an account head / flat →
        </a>
      }
      @if (!hasOpening()) {
        <a class="banner" routerLink="/opening" style="display:block">Enter opening balances to get correct reports →</a>
      }

      <div class="grid2 grid4w" style="margin-bottom:12px">
        <div class="stat"><div class="k">Income (month)</div><div class="v in">{{ fmt(pnl().totalIncome) }}</div></div>
        <div class="stat"><div class="k">Expense (month)</div><div class="v out">{{ fmt(pnl().totalExpense) }}</div></div>
        <div class="stat"><div class="k">Surplus (FY to date)</div><div class="v" [class.out]="ytd().surplus<0">{{ fmt(ytd().surplus) }}</div></div>
        <a class="stat" routerLink="/flats"><div class="k">Flats outstanding</div><div class="v out">{{ fmt(dueTotal()) }}</div><div class="k">{{ dueCount() }} flats owe</div></a>
      </div>

      <a class="card" routerLink="/invoices" style="display:block">
        <h3>Pending invoices</h3>
        <b class="out">₹{{ fmt(pendingInv().total) }}</b> <span class="muted">· {{ pendingInv().count }} to pay</span>
      </a>

      <div class="card">
        <h3>Quick actions</h3>
        <div class="row-btns">
          <a class="btn small" routerLink="/import">Upload statement</a>
          <a class="btn small ghost" routerLink="/entry">Add income / expense</a>
          <a class="btn small ghost" routerLink="/reports">Reports</a>
        </div>
      </div>
      @if (!store.canEdit()) { <div class="banner">You have read-only access.</div> }
    </div>
  `,
})
export class Home {
  store = inject(Store);
  fmt = (p: number) => money(p);
  private asAt = computed(() => {
    const t = todayIso(), r = this.store.range();
    return t < r.from ? r.from : t > r.to ? r.to : t;
  });
  private net = (id: string) => this.store.lines().filter(l => l.ledgerId === id && l.date <= this.asAt()).reduce((s, l) => s + l.dr - l.cr, 0);
  bank = computed(() => this.net('BANK'));
  cash = computed(() => this.net('CASH'));
  pendingInv = computed(() => {
    const p = this.store.invoices().filter(i => i.status === 'pending');
    return { count: p.length, total: p.reduce((s, i) => s + i.amount, 0) };
  });
  untagged = computed(() => this.store.fy()!.bankTxns.filter(t => !t.deleted && (t.status === 'untagged' ||
    (!t.flatNo && !t.splits?.length && !!this.store.ledgerMap().get(t.ledgerId ?? '')?.isFlatLedger))).length);
  hasOpening = computed(() => this.store.fy()!.openingBalances.some(o => !o.deleted));
  pnl = computed(() => {
    const ym = this.asAt().slice(0, 7);
    return incomeExpenditure(this.store.master()!, this.store.lines(), ym + '-01', monthEnd(ym));
  });
  ytd = computed(() => incomeExpenditure(this.store.master()!, this.store.lines(), this.store.range().from, this.asAt()));
  private fo = computed(() => flatOutstanding(this.store.master()!, this.store.lines(), this.asAt()));
  dueTotal = computed(() => this.fo().filter(f => f.outstanding > 0).reduce((s, f) => s + f.outstanding, 0));
  dueCount = computed(() => this.fo().filter(f => f.outstanding > 0).length);
}
