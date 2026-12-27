import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AppBar } from '../ui';
import { Store } from '../core/store.service';
import { balanceSheet, flatOutstanding, incomeExpenditure, trialBalance } from '../core/ledger-engine';
import { downloadCsv, money, monthEnd, monthName, todayIso } from '../core/utils';

type Tab = 'tb' | 'pl' | 'bs' | 'fo';

@Component({
  selector: 'app-reports',
  imports: [AppBar, FormsModule, RouterLink],
  template: `
    <app-bar title="Reports">
      <button class="icon-btn" (click)="csv()" aria-label="Download CSV">⇩</button>
      <button class="icon-btn" (click)="print()" aria-label="Print">🖶</button>
    </app-bar>
    <div class="page">
      <div class="seg">
        <button [class.on]="tab()==='tb'" (click)="tab.set('tb')">Trial Bal.</button>
        <button [class.on]="tab()==='pl'" (click)="tab.set('pl')">P&amp;L</button>
        <button [class.on]="tab()==='bs'" (click)="tab.set('bs')">Bal. Sheet</button>
        <button [class.on]="tab()==='fo'" (click)="tab.set('fo')">Flats Due</button>
      </div>
      <div class="row-btns" style="margin-bottom:12px;align-items:center">
        @if (tab()==='pl') {
          <select class="in" style="flex:1" [ngModel]="from()" (ngModelChange)="from.set($event)">
            <option [value]="store.range().from">From FY start</option>
            @for (m of store.months(); track m) { <option [value]="m+'-01'">From {{ mn(m) }}</option> }
          </select>
        }
        <select class="in" style="flex:1" [ngModel]="upto()" (ngModelChange)="upto.set($event)">
          @for (m of store.months(); track m) { <option [value]="m">{{ tab()==='pl' ? 'To' : 'As at' }} {{ mn(m) }}</option> }
        </select>
      </div>
      <p class="muted" style="margin:0 0 8px">{{ store.cfg().appTitle }} · {{ store.fyLabel() }}</p>

      @if (suspense() !== 0) { <div class="banner">₹{{ fmt(abs(suspense())) }} is still in <b>Suspense</b> (untagged bank entries). Tag them for accurate reports.
        <a routerLink="/txns" [queryParams]="{ f: 'untagged' }"><b>Review →</b></a></div> }

      @switch (tab()) {
        @case ('tb') {
          <div class="card"><table class="tbl">
            <thead><tr><th>Ledger</th><th class="num">Debit</th><th class="num">Credit</th></tr></thead>
            <tbody>
              @for (r of tb().rows; track r.ledger.id) { <tr><td><a [routerLink]="['/statement']" [queryParams]="{ ledger: r.ledger.id }">{{ r.ledger.name }} ›</a></td><td class="num">{{ r.dr ? fmt(r.dr) : '' }}</td><td class="num">{{ r.cr ? fmt(r.cr) : '' }}</td></tr> }
              <tr class="tot"><td>Total</td><td class="num">{{ fmt(tb().totalDr) }}</td><td class="num">{{ fmt(tb().totalCr) }}</td></tr>
            </tbody></table>
            @if (tb().totalDr !== tb().totalCr) { <div class="banner err" style="margin-top:10px">Trial balance does not tally!</div> }
          </div>
        }
        @case ('pl') {
          <div class="card"><h3>Income</h3><table class="tbl"><tbody>
            @for (g of pl().income; track g.name) { @for (r of g.rows; track r.ledger.id) { <tr><td>{{ r.ledger.name }}</td><td class="num">{{ fmt(r.amount) }}</td></tr> } }
            <tr class="tot"><td>Total income</td><td class="num">{{ fmt(pl().totalIncome) }}</td></tr></tbody></table></div>
          <div class="card"><h3>Expenditure</h3><table class="tbl"><tbody>
            @for (g of pl().expense; track g.name) { @for (r of g.rows; track r.ledger.id) { <tr><td>{{ r.ledger.name }}</td><td class="num">{{ fmt(r.amount) }}</td></tr> } }
            <tr class="tot"><td>Total expenditure</td><td class="num">{{ fmt(pl().totalExpense) }}</td></tr></tbody></table></div>
          <div class="card"><table class="tbl"><tbody>
            <tr class="tot"><td>{{ pl().surplus >= 0 ? 'Surplus' : 'Deficit' }}</td><td class="num" [class.in]="pl().surplus>=0" [class.out]="pl().surplus<0">{{ fmt(abs(pl().surplus)) }}</td></tr></tbody></table></div>
        }
        @case ('bs') {
          <div class="card"><h3>Liabilities &amp; Funds</h3><table class="tbl"><tbody>
            @for (g of bs().liabilities; track g.name) {
              <tr class="grp"><td colspan="2">{{ g.name }}</td></tr>
              @for (r of g.rows; track r.ledger.id) { <tr><td>{{ r.ledger.name }}</td><td class="num">{{ fmt(r.amount) }}</td></tr> }
            }
            <tr><td>Surplus / (deficit) for the year</td><td class="num">{{ fmt(bs().surplus) }}</td></tr>
            <tr class="tot"><td>Total</td><td class="num">{{ fmt(bs().totalLiabilities) }}</td></tr></tbody></table></div>
          <div class="card"><h3>Assets</h3><table class="tbl"><tbody>
            @for (g of bs().assets; track g.name) {
              <tr class="grp"><td colspan="2">{{ g.name }}</td></tr>
              @for (r of g.rows; track r.ledger.id) { <tr><td>{{ r.ledger.name }}</td><td class="num">{{ fmt(r.amount) }}</td></tr> }
            }
            <tr class="tot"><td>Total</td><td class="num">{{ fmt(bs().totalAssets) }}</td></tr></tbody></table>
            @if (bs().totalAssets !== bs().totalLiabilities) { <div class="banner err" style="margin-top:10px">Balance sheet does not tally.</div> }
          </div>
        }
        @case ('fo') {
          <div class="card"><table class="tbl">
            <thead><tr><th>Flat</th><th class="hide-m">Owner</th><th class="num">Billed</th><th class="num">Paid</th><th class="num">Due</th></tr></thead>
            <tbody>
              @for (r of fo(); track r.flat.id) {
                <tr><td><a [routerLink]="['/flats', r.flat.flatNo]"><b>{{ r.flat.flatNo }}</b><br><span class="muted only-m" style="display:inline">{{ r.flat.ownerName || 'no owner name' }}</span></a></td>
                  <td class="hide-m">{{ r.flat.ownerName || '—' }}</td>
                  <td class="num">{{ f0(r.opening + r.demanded) }}</td><td class="num">{{ f0(r.received) }}</td>
                  <td class="num" [class.out]="r.outstanding>0"><b>{{ r.outstanding<0 ? 'Adv ' + f0(-r.outstanding) : f0(r.outstanding) }}</b>@if (r.outstanding>0) { <br><span class="muted">{{ r.monthsDue.toFixed(1) }} mo</span> }</td></tr>
              }
              <tr class="tot"><td>Total</td><td class="hide-m"></td><td class="num">{{ f0(foTotal('opening') + foTotal('demanded')) }}</td>
                <td class="num">{{ f0(foTotal('received')) }}</td><td class="num">{{ f0(foTotal('outstanding')) }}</td></tr>
            </tbody></table>
          </div>
        }
      }
    </div>
  `,
})
export class Reports {
  store = inject(Store);
  fmt = money; mn = monthName; abs = Math.abs;
  f0 = (p: number) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(p / 100);
  tab = signal<Tab>('tb');
  upto = signal(this.defaultMonth());
  from = signal(this.store.range().from);

  private defaultMonth() {
    const t = todayIso().slice(0, 7), ms = this.store.months();
    return ms.includes(t) ? t : t < ms[0] ? ms[0] : ms[11];
  }
  private to = computed(() => monthEnd(this.upto()));
  tb = computed(() => trialBalance(this.store.master()!, this.store.lines(), this.to()));
  pl = computed(() => incomeExpenditure(this.store.master()!, this.store.lines(), this.from(), this.to()));
  bs = computed(() => balanceSheet(this.store.master()!, this.store.lines(), this.store.range().from, this.to()));
  fo = computed(() => flatOutstanding(this.store.master()!, this.store.lines(), this.to()));
  suspense = computed(() => this.tb().rows.find(r => r.ledger.id === 'SUSPENSE')?.dr ?? 0);
  foTotal = (k: 'opening' | 'demanded' | 'received' | 'outstanding') => this.fo().reduce((s, r) => s + r[k], 0);

  print() { window.print(); }
  csv() {
    const f = (p: number) => (p / 100).toFixed(2);
    const t = this.tab(), name = `${t}-${this.store.fyLabel()}-${this.upto()}.csv`;
    if (t === 'tb') downloadCsv(name, [['Ledger', 'Debit', 'Credit'], ...this.tb().rows.map(r => [r.ledger.name, f(r.dr), f(r.cr)]), ['Total', f(this.tb().totalDr), f(this.tb().totalCr)]]);
    if (t === 'pl') downloadCsv(name, [['Type', 'Ledger', 'Amount'],
      ...this.pl().income.flatMap(g => g.rows.map(r => ['Income', r.ledger.name, f(r.amount)])),
      ...this.pl().expense.flatMap(g => g.rows.map(r => ['Expense', r.ledger.name, f(r.amount)])), ['Surplus', '', f(this.pl().surplus)]]);
    if (t === 'bs') downloadCsv(name, [['Side', 'Ledger', 'Amount'],
      ...this.bs().liabilities.flatMap(g => g.rows.map(r => ['Liabilities', r.ledger.name, f(r.amount)])), ['Liabilities', 'Surplus for the year', f(this.bs().surplus)],
      ...this.bs().assets.flatMap(g => g.rows.map(r => ['Assets', r.ledger.name, f(r.amount)]))]);
    if (t === 'fo') downloadCsv(name, [['Flat', 'Owner', 'Opening', 'Demand', 'Paid', 'Outstanding'],
      ...this.fo().map(r => [r.flat.flatNo, r.flat.ownerName, f(r.opening), f(r.demanded), f(r.received), f(r.outstanding)])]);
  }
}
