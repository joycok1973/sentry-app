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
    <app-bar [title]="store.cfg().tenantName" [yearButton]="true" />
    <div class="page">
      <div class="hero">
        <a routerLink="/reports" [queryParams]="{ tab: 'ledger', ledger: 'BANK' }" style="display:block;color:inherit">
          <div class="k">Bank balance ›</div>
          <div class="v">₹{{ fmt(bank()) }}</div>
        </a>
        <a class="k" routerLink="/reports" [queryParams]="{ tab: 'ledger', ledger: 'CASH' }" style="display:inline-block;color:inherit;margin-top:6px;padding:4px 0">Petty cash ₹{{ fmt(cash()) }} ›</a>
      </div>

      @if (yearMissing()) {
        <a class="banner" routerLink="/years" style="display:block">Financial year {{ store.currentYear() }} has not been added yet →</a>
      }
      @if (untagged() > 0) {
        <a class="banner" routerLink="/txns" [queryParams]="{ f: 'untagged' }" style="display:block">
          <b>{{ untagged() }}</b> bank entries need an account head / flat →
        </a>
      }
      @if (!hasOpening()) {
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

      <a class="card" routerLink="/vendor-statements" style="display:block">
        <h3>To pay to vendors</h3>
        @if (toPay(); as p) { <b class="out">₹{{ fmt(p.total) }}</b> <span class="muted">· {{ p.count }} vendor{{ p.count === 1 ? '' : 's' }}</span> }
        @else { <span class="muted">Open to see balances</span> }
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
  yearMissing = () => this.store.perm() === 'admin' && this.store.years().length > 0 && !this.store.years().some(y => y.fy === this.store.currentYear());
  store = inject(Store);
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
  /** Invoices less linked payments over all vendors (negative when more was paid), as on Vendor statements. */
  toPay = computed(() => {
    const paid = this.store.vendorPayments();
    if (!paid) return null;
    const bal = new Map(this.store.vendors().map(v => [v.id, 0]));
    for (const i of this.store.invoices()) if (bal.has(i.vendorId ?? '')) bal.set(i.vendorId!, bal.get(i.vendorId!)! + i.amount);
    for (const p of paid) if (bal.has(p.vendorId)) bal.set(p.vendorId, bal.get(p.vendorId)! - p.amount);
    const all = [...bal.values()];
    return { count: all.filter(v => v > 0).length, total: all.reduce((s, v) => s + v, 0) };
  });
  constructor() { this.store.loadVendorPayments().catch(() => { /* the card then says to open the list */ }); }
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
