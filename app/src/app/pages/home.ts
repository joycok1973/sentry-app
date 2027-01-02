import { ReportNav } from '../core/report-nav';
import { Component, computed, inject, signal } from '@angular/core';
import { ApiService } from '../core/api.service';
import { balance } from '../core/parties';
import { RouterLink } from '@angular/router';
import { AppBar } from '../ui';
import { Store } from '../core/store.service';
import { flatOutstanding, incomeExpenditure } from '../core/ledger-engine';
import { money, monthEnd, todayIso } from '../core/utils';

@Component({
  selector: 'app-home',
  imports: [AppBar, RouterLink],
  template: `
    <app-bar [title]="store.cfg().tenantName" [yearButton]="true" />
    <div class="page">
      <div class="hero">
        <a routerLink="/reports" [queryParams]="{ tab: 'ledger', ledger: 'BANK' }" style="display:block;color:inherit">
          <div class="k">Bank balance ›</div>
          <div class="v">₹{{ fmt(bank()) }}</div>
        </a>
        <a class="k" routerLink="/reports" [queryParams]="{ tab: 'ledger', ledger: 'CASH' }" style="display:inline-block;color:inherit;margin-top:6px;padding:4px 0">Petty cash ₹{{ fmt(cash()) }} ›</a>
      </div>

      @if (waiting()) {
        <a class="banner" routerLink="/users" style="display:block"><b>{{ waiting() }}</b> registration(s) waiting for your approval →</a>
      }
      @if (yearMissing()) {
        <a class="banner" routerLink="/years" style="display:block">Financial year {{ store.currentYear() }} has not been added yet →</a>
      }
      @if (untagged() > 0) {
        <a class="banner" routerLink="/txns" [queryParams]="{ f: 'untagged' }" style="display:block">
          <b>{{ untagged() }}</b> bank entries need an account head / flat →
        </a>
      }
      @if (!hasOpening() && store.perm() !== 'read') {
        <a class="banner" routerLink="/opening" style="display:block">Enter opening balances to get correct reports →</a>
      }

      <div class="grid2 grid4w" style="margin-bottom:12px">
        <a class="stat" routerLink="/reports" [queryParams]="monthReport()"><div class="k">Income (month) ›</div><div class="v in">{{ fmt(pnl().totalIncome) }}</div></a>
        <a class="stat" routerLink="/reports" [queryParams]="monthReport()"><div class="k">Expense (month) ›</div><div class="v out">{{ fmt(pnl().totalExpense) }}</div></a>
        <a class="stat" routerLink="/reports" [queryParams]="monthReport()"><div class="k">Surplus (month) ›</div><div class="v" [class.out]="pnl().surplus<0">{{ fmt(pnl().surplus) }}</div></a>
        <a class="stat" routerLink="/reports" [queryParams]="{ tab: 'fo', upto: month() }"><div class="k">Flats outstanding ›</div><div class="v out">{{ fmt(dueTotal()) }}</div><div class="k">{{ dueCount() }} flats owe</div></a>
      </div>

      <a class="card" routerLink="/reports" [queryParams]="{ tab: 'ledger', ledger: 'MAINT_RECV', lfrom: month(), lto: month() }" style="display:block">
        <h3>MMC collected</h3>
        <b class="in" style="font-size:20px">₹{{ fmt(mmc().year) }}</b> <span class="muted">this year · ₹{{ fmt(mmc().month) }} this month</span>
      </a>

      <div class="grid2" style="margin-bottom:12px">
        <a class="stat" routerLink="/vendor-statements" [queryParams]="{ side: 'payable' }"><div class="k">To pay ›</div><div class="v out">{{ owed() ? fmt(owed()!.pay) : '…' }}</div></a>
        <a class="stat" routerLink="/vendor-statements" [queryParams]="{ side: 'receivable' }"><div class="k">To receive, besides MMC ›</div><div class="v in">{{ owed() ? fmt(owed()!.receive) : '…' }}</div></a>
      </div>

      <div class="card">
        <h3>Quick actions</h3>
        <div class="row-btns">
          @if (store.perm() !== 'read') {
            <a class="btn small" routerLink="/import">Upload statement</a>
            <a class="btn small ghost" routerLink="/entry">Add income / expense</a>
          }
          <a class="btn small ghost" routerLink="/reports" (click)="reports.home()">Reports</a>
        </div>
      </div>
      @if (!store.canEdit()) { <div class="banner">You have read-only access.</div> }
    </div>
  `,
})
export class Home {
  store = inject(Store);
  reports = inject(ReportNav);
  private api = inject(ApiService);
  /** Registrations of flat owners not yet approved; read quietly, and only for admins. */
  waiting = signal(0);
  constructor() {
    if (this.store.perm() === 'admin') this.api.owners(true).then(o => this.waiting.set(o.filter(x => !x.approved).length)).catch(() => {});
  }
  yearMissing = () => this.store.perm() === 'admin' && this.store.years().length > 0 && !this.store.years().some(y => y.fy === this.store.currentYear());
  fmt = (p: number) => money(p);
  private asAt = computed(() => {
    const t = todayIso(), r = this.store.range();
    return t < r.from ? r.from : t > r.to ? r.to : t;
  });
  month = computed(() => this.asAt().slice(0, 7));
  monthReport = computed(() => ({ tab: 'pl', from: this.month() + '-01', upto: this.month() }));
  private net = (id: string) => this.store.lines().filter(l => l.ledgerId === id && l.date <= this.asAt()).reduce((s, l) => s + l.dr - l.cr, 0);
  bank = computed(() => this.net('BANK'));
  cash = computed(() => this.net('CASH'));
  /** Maintenance money actually received (bank and manual entries), whether it paid this year's demand or arrears. */
  mmc = computed(() => {
    const to = this.asAt(), ym = to.slice(0, 7);
    let year = 0, month = 0;
    for (const l of this.store.lines()) {
      if ((l.ledgerId !== 'MAINT_RECV' && l.ledgerId !== 'MAINT_INC') || (l.ref !== 'bank' && l.ref !== 'manual') || l.date > to) continue;
      year += l.cr - l.dr;
      if (l.date.startsWith(ym)) month += l.cr - l.dr;
    }
    return { year, month };
  });
  /** Unpaid bills less advances over all parties, as on Party statements. */
  owed = computed(() => {
    const l = this.store.partyLines();
    return l ? { pay: balance(l, 'payable').balance, receive: balance(l, 'receivable').balance } : null;
  });
  untagged = computed(() => this.store.fy()!.bankTxns.filter(t => !t.deleted && (t.status === 'untagged' ||
    (!t.flatNo && !t.splits?.length && !!this.store.ledgerMap().get(t.ledgerId ?? '')?.isFlatLedger))).length);
  hasOpening = computed(() => this.store.fy()!.openingBalances.some(o => !o.deleted));
  pnl = computed(() => {
    const ym = this.asAt().slice(0, 7);
    return incomeExpenditure(this.store.master()!, this.store.lines(), ym + '-01', monthEnd(ym));
  });
  private fo = computed(() => flatOutstanding(this.store.master()!, this.store.lines(), this.asAt()));
  dueTotal = computed(() => this.fo().filter(f => f.outstanding > 0).reduce((s, f) => s + f.outstanding, 0));
  dueCount = computed(() => this.fo().filter(f => f.outstanding > 0).length);
}
