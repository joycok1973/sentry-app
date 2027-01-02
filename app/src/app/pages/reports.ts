import { Component, computed, effect, inject, signal, viewChild } from '@angular/core';
import { AccessTrail } from '../core/access.service';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ReportNav, ReportTab } from '../core/report-nav';
import { StmtRow } from '../core/statement';
import { Card, CardLine, cardsText } from '../core/cards-text';
import { AppBar, Sheet } from '../ui';
import { ApiService } from '../core/api.service';
import { Ledger } from './ledger';
import { Store } from '../core/store.service';
import { balanceSheet, flatOutstanding, incomeExpenditure, trialBalance } from '../core/ledger-engine';
import { captureCsv, downloadCsv, money, monthEnd, monthName, todayIso, periodText, asOnText } from '../core/utils';
import { ShareButtons } from '../core/share-buttons';


@Component({
  selector: 'app-reports',
  imports: [AppBar, FormsModule, NgTemplateOutlet, RouterLink, Ledger, Sheet, ShareButtons],
  template: `
    <app-bar title="Reports" [backFn]="nav.canBack() ? stepBack : undefined">
      @if (tab()!=='menu') {
        <button type="button" class="round-btn" (click)="csv()" aria-label="Download CSV" title="Download CSV"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 11l5 5 5-5M5 20h14"/></svg></button>
        <app-share [csv]="shareRows" [heading]="shareHeading()" [period]="period()" [text]="ownText()" />
      }
    </app-bar>
    <div class="page">
      @if (tab()==='menu') {
        <div class="list">
          <a class="item" (click)="show('ledger')"><div class="main"><div class="t">Ledger</div><div class="s">Statement of one account or flat</div></div>›</a>
          <a class="item" (click)="show('tb')"><div class="main"><div class="t">Trial balance</div><div class="s">Every account, debit and credit</div></div>›</a>
          <a class="item" (click)="show('pl')"><div class="main"><div class="t">Income &amp; Expenditure</div><div class="s">Surplus or deficit for a period</div></div>›</a>
          <a class="item" (click)="show('bs')"><div class="main"><div class="t">Balance sheet</div><div class="s">Funds, liabilities and assets</div></div>›</a>
          <a class="item" (click)="show('fo')"><div class="main"><div class="t">Flats Due</div><div class="s">What each flat owes</div></div>›</a>
          <a class="item" routerLink="/outstanding"><div class="main"><div class="t">Outstanding (bill-wise)</div><div class="s">What each flat owes, with unpaid months</div></div>›</a>
          <a class="item" routerLink="/reconcile"><div class="main"><div class="t">Reconciliation</div><div class="s">Match payments to bills, flat by flat</div></div>›</a>
          <a class="item" routerLink="/saved-dues"><div class="main"><div class="t">Saved reports</div><div class="s">Reports as they stood when saved</div></div>›</a>
        </div>
      } @else {
      <h3 style="margin:0 0 4px">{{ title() }}</h3>
      <p class="muted" style="margin:0 0 8px;font-size:12.5px">Tap an account name, flat or narration to open it</p>
      @if (tab()==='ledger') { <app-ledger [(ledger)]="nav.lgLedger" [(flat)]="nav.lgFlat" [(from)]="nav.lgFrom" [(to)]="nav.lgTo" (entry)="openEntry($event)" />
      <ng-container *ngTemplateOutlet="saveBar" /> } @else {
      <div class="row-btns" style="margin-bottom:12px;align-items:center">
        @if (tab()==='pl') {
          <select class="in" style="flex:1" [ngModel]="from()" (ngModelChange)="from.set($event)">
            <option [value]="store.range().from">From FY start</option>
            @for (m of store.months(); track m) { <option [value]="m+'-01'">From {{ mn(m) }}</option> }
          </select>
        }
        @if (tab()==='tb') {
          <select class="in" style="flex:1" [ngModel]="nav.tbFrom()" (ngModelChange)="nav.tbFrom.set($event)">
            <option value="">From FY start</option>
            @for (m of store.months(); track m) { <option [value]="m">From {{ mn(m) }}</option> }
          </select>
        }
        <select class="in" style="flex:1" [ngModel]="upto()" (ngModelChange)="upto.set($event)">
          @for (m of store.months(); track m) { <option [value]="m">{{ tab()==='pl' || tab()==='tb' ? 'To' : 'As at' }} {{ mn(m) }}</option> }
        </select>
        @if (tab()==='fo') {
          <label style="display:flex;gap:6px;align-items:center;white-space:nowrap"><input type="checkbox" role="switch" [ngModel]="pendingOnly()" (ngModelChange)="pendingOnly.set($event)"> Pending only</label>
        }
      </div>
      <p class="muted" style="margin:0 0 8px">{{ store.cfg().appTitle }} · {{ store.fyLabel() }}</p>

      @if (suspense() !== 0) { <div class="banner">₹{{ fmt(abs(suspense())) }} is still in <b>Suspense</b> (untagged bank entries). Tag them for accurate reports.
        <a routerLink="/txns" [queryParams]="{ f: 'untagged' }"><b>Review →</b></a></div> }

      @switch (tab()) {
        @case ('tb') {
          <div class="card"><table class="tbl">
            <thead><tr><th>Ledger</th><th class="num">Debit</th><th class="num">Credit</th></tr></thead>
            <tbody>
              @for (r of tb().rows; track r.ledger.id) { <tr [class.sep]="$index > 0 && r.ledger.type !== tb().rows[$index - 1].ledger.type" [class.sel]="picked()==='tb'+r.ledger.id" (click)="picked.set('tb'+r.ledger.id)"><td class="acct" title="Open ledger" (click)="$event.stopPropagation(); picked.set('tb'+r.ledger.id); drillTb(r.ledger.id)">{{ r.ledger.name }} ›</td><td class="num">{{ r.dr ? fmt(r.dr) : '' }}</td><td class="num">{{ r.cr ? fmt(r.cr) : '' }}</td></tr> }
              <tr class="tot"><td>Total</td><td class="num">{{ fmt(tb().totalDr) }}</td><td class="num">{{ fmt(tb().totalCr) }}</td></tr>
            </tbody></table>
            @if (tb().totalDr !== tb().totalCr) { <div class="banner err" style="margin-top:10px">Trial balance does not tally!</div> }
          </div>
        }
        @case ('pl') {
          <div class="card"><h3>Income</h3><table class="tbl"><tbody>
            @for (g of pl().income; track g.name) { @for (r of g.rows; track r.ledger.id) { <tr [class.sel]="picked()==='pl'+r.ledger.id" (click)="picked.set('pl'+r.ledger.id)"><td class="acct" title="Open ledger" (click)="$event.stopPropagation(); picked.set('pl'+r.ledger.id); drillPl(r.ledger.id)">{{ r.ledger.name }} ›</td><td class="num">{{ fmt(r.amount) }}</td></tr> } }
            <tr class="tot"><td>Total income</td><td class="num">{{ fmt(pl().totalIncome) }}</td></tr></tbody></table></div>
          <div class="card"><h3>Expenditure</h3><table class="tbl"><tbody>
            @for (g of pl().expense; track g.name) { @for (r of g.rows; track r.ledger.id) { <tr [class.sel]="picked()==='pl'+r.ledger.id" (click)="picked.set('pl'+r.ledger.id)"><td class="acct" title="Open ledger" (click)="$event.stopPropagation(); picked.set('pl'+r.ledger.id); drillPl(r.ledger.id)">{{ r.ledger.name }} ›</td><td class="num">{{ fmt(r.amount) }}</td></tr> } }
            <tr class="tot"><td>Total expenditure</td><td class="num">{{ fmt(pl().totalExpense) }}</td></tr></tbody></table></div>
          <div class="card"><table class="tbl"><tbody>
            <tr class="tot"><td>{{ pl().surplus >= 0 ? 'Surplus' : 'Deficit' }}</td><td class="num" [class.in]="pl().surplus>=0" [class.out]="pl().surplus<0">{{ fmt(abs(pl().surplus)) }}</td></tr></tbody></table></div>
        }
        @case ('bs') {
          <div class="card"><h3>Liabilities &amp; Funds</h3><table class="tbl"><tbody>
            @for (g of bs().liabilities; track g.name) {
              <tr class="grp"><td colspan="2">{{ g.name }}</td></tr>
              @for (r of g.rows; track r.ledger.id) { <tr [class.sel]="picked()==='bs'+r.ledger.id" (click)="picked.set('bs'+r.ledger.id)"><td class="acct" title="Open ledger" (click)="$event.stopPropagation(); picked.set('bs'+r.ledger.id); drill(r.ledger.id)">{{ r.ledger.name }} ›</td><td class="num">{{ fmt(r.amount) }}</td></tr> }
            }
            <tr><td>Surplus / (deficit) for the year</td><td class="num">{{ fmt(bs().surplus) }}</td></tr>
            <tr class="tot"><td>Total</td><td class="num">{{ fmt(bs().totalLiabilities) }}</td></tr></tbody></table></div>
          <div class="card"><h3>Assets</h3><table class="tbl"><tbody>
            @for (g of bs().assets; track g.name) {
              <tr class="grp"><td colspan="2">{{ g.name }}</td></tr>
              @for (r of g.rows; track r.ledger.id) { <tr [class.sel]="picked()==='bs'+r.ledger.id" (click)="picked.set('bs'+r.ledger.id)"><td class="acct" title="Open ledger" (click)="$event.stopPropagation(); picked.set('bs'+r.ledger.id); drill(r.ledger.id)">{{ r.ledger.name }} ›</td><td class="num">{{ fmt(r.amount) }}</td></tr> }
            }
            <tr class="tot"><td>Total</td><td class="num">{{ fmt(bs().totalAssets) }}</td></tr></tbody></table>
            @if (bs().totalAssets !== bs().totalLiabilities) { <div class="banner err" style="margin-top:10px">Balance sheet does not tally.</div> }
          </div>
        }
        @case ('fo') {
          <div class="card"><table class="tbl">
            <thead><tr><th>Flat</th><th class="hide-m">Owner</th><th class="num">Billed</th><th class="num">Paid</th><th class="num">Due</th></tr></thead>
            <tbody>
              @for (r of foRows(); track r.flat.id) {
                <tr [class.sel]="picked()==='fo'+r.flat.flatNo" (click)="picked.set('fo'+r.flat.flatNo)"><td class="acct" title="Open flat ledger" (click)="$event.stopPropagation(); picked.set('fo'+r.flat.flatNo); drillFlat(r.flat.flatNo)"><b>{{ r.flat.flatNo }}</b> ›<br><span class="muted only-m" style="display:inline">{{ r.flat.ownerName || 'no owner name' }}</span></td>
                  <td class="hide-m">{{ r.flat.ownerName || '—' }}</td>
                  <td class="num">{{ f0(r.opening + r.advanceIn + r.demanded) }}</td><td class="num">{{ f0(r.received + r.advanceIn) }}</td>
                  <td class="num" [class.out]="r.outstanding>0"><b>{{ r.outstanding<0 ? 'Adv ' + f0(-r.outstanding) : f0(r.outstanding) }}</b>@if (r.outstanding>0) { <br><span class="muted">{{ r.monthsDue.toFixed(1) }} mo</span> }</td></tr>
              } @empty { <tr><td colspan="5" class="muted">No pending dues.</td></tr> }
              <tr class="tot"><td>Total</td><td class="hide-m"></td><td class="num">{{ f0(foTotal('opening') + foTotal('advanceIn') + foTotal('demanded')) }}</td>
                <td class="num">{{ f0(foTotal('received') + foTotal('advanceIn')) }}</td><td class="num">{{ f0(foTotal('outstanding')) }}</td></tr>
            </tbody></table>
          </div>
        }
      }
      <ng-container *ngTemplateOutlet="saveBar" />
      }
      }
    </div>
    <ng-template #saveBar>
      @if (saveError() && !saving()) { <div class="banner err">{{ saveError() }}</div> }
      <div class="row-btns bottom-bar">
        @if (store.perm() !== 'read') { <button type="button" class="btn" [disabled]="busy()" (click)="tab() === 'fo' ? askSave() : saveTable()">Save report</button> }
        <a class="btn ghost" routerLink="/saved-dues" [queryParams]="{ kind: savedKind() }">Saved reports</a>
      </div>
    </ng-template>
    @if (saving()) {
      <app-sheet (closed)="saving.set(false)">
        <h2 style="font-size:17px;margin-bottom:8px">Save flat dues report</h2>
        <p class="muted">Every flat's dues are stored as they stand on this date. Later changes to the books do not alter the saved report.</p>
        <label class="f">As on<input type="date" [min]="store.range().from" [max]="lastDay()" [ngModel]="asOn()" (ngModelChange)="asOn.set($event)"></label>
        @if (saveError()) { <div class="banner err">{{ saveError() }}</div> }
        <button type="button" class="btn block" [disabled]="busy() || !dateOk()" (click)="saveReport()">Save</button>
      </app-sheet>
    }
  `,
})
export class Reports {
  store = inject(Store);
  fmt = money; mn = monthName; abs = Math.abs;
  f0 = (p: number) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(p / 100);
  picked = signal('');   // row highlighted in the tables
  nav = inject(ReportNav); private router = inject(Router);
  tab = this.nav.tab; upto = this.nav.upto; from = this.nav.from;
  constructor() {
    // which report is open is not in the address, so it is told from here
    const access = inject(AccessTrail);
    effect(() => { if (this.tab() !== 'menu') access.note('Screen', 'Reports', this.title()); });
    const q = inject(ActivatedRoute).snapshot.queryParamMap;
    const tab = q.get('tab') as ReportTab | null;
    if (tab) {   // opened from a link: start afresh on what it asks for
      this.nav.newYear();
      this.tab.set(tab); this.upto.set(q.get('upto') ?? ''); this.from.set(q.get('from') ?? '');
      this.nav.lgLedger.set(q.get('ledger') ?? 'BANK'); this.nav.lgFlat.set(q.get('flat') ?? '');
      this.nav.lgFrom.set(q.get('lfrom') ?? ''); this.nav.lgTo.set(q.get('lto') ?? '');
      // the request is used once, so coming back from an entry keeps the place reached since
      setTimeout(() => this.router.navigate(['/reports'], { replaceUrl: true }));
    }
    if (!this.store.months().includes(this.upto())) this.upto.set(this.defaultMonth());
    if (!this.from()) this.from.set(this.store.range().from);
  }
  stepBack = () => this.nav.goBack();
  show(tab: ReportTab) { this.nav.open(tab); window.scrollTo(0, 0); }
  title() { return ({ menu: '', ledger: 'Ledger', tb: 'Trial balance', pl: 'Income & Expenditure', bs: 'Balance sheet', fo: 'Flats Due' })[this.tab()]; }
  drill(id: string) { this.nav.drillLedger(id, '', '', this.upto()); window.scrollTo(0, 0); }
  drillPl(id: string) {
    const f = this.from().slice(0, 7);
    this.nav.drillLedger(id, '', this.from() === this.store.range().from ? '' : f, this.upto()); window.scrollTo(0, 0);
  }
  drillFlat(flatNo: string) { this.nav.drillLedger('MAINT_RECV', flatNo, '', this.upto()); window.scrollTo(0, 0); }
  /** From a ledger row to the entry it came from. */
  openEntry(r: StmtRow) {
    if (r.ref === 'bank') this.router.navigate(['/txns'], { queryParams: { open: r.refId } });
    else if (r.ref === 'manual') this.router.navigate(['/entry'], { queryParams: { id: r.refId } });
    else if (r.ref === 'flatdue') this.router.navigate(['/opening'], { queryParams: { account: 'MAINT_RECV', party: 'f:' + this.store.datedDues().find(d => d.id === r.refId)?.flatNo } });
    else if (r.ref === 'bill') this.router.navigate(['/invoices'], { queryParams: { open: r.refId } });
  }

  private defaultMonth() {
    const t = todayIso().slice(0, 7), ms = this.store.months();
    return ms.includes(t) ? t : t < ms[0] ? ms[0] : ms[11];
  }
  private to = computed(() => monthEnd(this.upto()));
  /** From the start: balances as they stand. From a later month: only what moved in the period. */
  tb = computed(() => {
    const from = this.nav.tbFrom(), lines = this.store.lines();
    return trialBalance(this.store.master()!, from ? lines.filter(l => l.ref !== 'opening' && l.date >= from + '-01') : lines, this.to());
  });
  drillTb(id: string) {
    const from = this.nav.tbFrom();
    if (!from) return this.drill(id);
    this.nav.drillLedger(id, '', from, this.upto()); window.scrollTo(0, 0);
  }
  pl = computed(() => incomeExpenditure(this.store.master()!, this.store.lines(), this.from(), this.to()));
  bs = computed(() => balanceSheet(this.store.master()!, this.store.lines(), this.store.range().from, this.to()));
  fo = computed(() => flatOutstanding(this.store.master()!, this.store.lines(), this.to()));
  pendingOnly = signal(true);
  foRows = computed(() => this.pendingOnly() ? this.fo().filter(r => r.outstanding > 0) : this.fo());
  /** Everything still untagged, received and paid added together: netting them could hide both. */
  suspense = computed(() => this.store.lines().filter(l => l.ledgerId === 'SUSPENSE' && l.date <= this.to()).reduce((s, l) => s + l.dr + l.cr, 0));
  foTotal = (k: 'opening' | 'demanded' | 'received' | 'outstanding' | 'advanceIn') => this.foRows().reduce((s, r) => s + r[k], 0);

  // ---------- sharing: the tab on screen ----------
  shareRows = () => this.csv();
  private flatText = () => this.shareText();
  private cardText = () => cardsText(this.cardTitle(), this.heading(), this.cards());
  /** Tabs that are not a plain table write their message as the screen is laid out; the others use the CSV rows. */
  ownText() { const t = this.tab(); return t === 'fo' ? this.flatText : t === 'bs' || t === 'pl' ? this.cardText : undefined; }
  private cardTitle() { return `${this.store.cfg().appTitle} · ${this.store.fyLabel()}`; }
  private cards(): Card[] {
    const amount = (label: string, p: number): CardLine => ({ label, value: this.fmt(p) });
    const total = (label: string, p: number): CardLine => ({ label, value: this.fmt(p), kind: 'total' });
    if (this.tab() === 'pl') {
      const p = this.pl(), surplus = p.surplus >= 0;
      return [
        { heading: 'Income', lines: [...p.income.flatMap(g => g.rows.map(r => amount(r.ledger.name, r.amount))), total('Total income', p.totalIncome)] },
        { heading: 'Expenditure', lines: [...p.expense.flatMap(g => g.rows.map(r => amount(r.ledger.name, r.amount))), total('Total expenditure', p.totalExpense)] },
        { lines: [{ label: surplus ? 'Surplus' : 'Deficit', value: this.fmt(Math.abs(p.surplus)), kind: 'total' }] },
      ];
    }
    const b = this.bs();
    const groups = (list: typeof b.assets) => list.flatMap(g => [{ label: g.name, kind: 'group' } as CardLine, ...g.rows.map(r => amount(r.ledger.name, r.amount))]);
    return [
      { heading: 'Liabilities & Funds', lines: [...groups(b.liabilities), amount('Surplus / (deficit) for the year', b.surplus), total('Total', b.totalLiabilities)] },
      { heading: 'Assets', lines: [...groups(b.assets), total('Total', b.totalAssets)] },
    ];
  }
  period() {
    const first = this.store.range().from, end = this.to(), today = this.store.lastDay();
    const to = end > today ? today : end;
    switch (this.tab()) {
      case 'ledger': return this.ledgerView()?.period() ?? '';
      case 'tb': return periodText(this.nav.tbFrom() ? this.nav.tbFrom() + '-01' : first, to);
      case 'pl': return periodText(this.from(), to);
      default: return asOnText(to);
    }
  }
  /** A flat's statement is headed as it is on the other screens that show it. */
  shareHeading() { return (this.tab() === 'ledger' && this.ledgerView()?.title()) || this.heading(); }
  heading() {
    const to = monthName(this.upto());
    switch (this.tab()) {
      case 'ledger': return `Statement: ${this.nav.lgFlat() ? 'flat ' + this.nav.lgFlat() : this.store.ledgerName(this.nav.lgLedger())}`;
      case 'tb': return `Trial balance to ${to}`;
      case 'pl': return `Income and expenditure to ${to}`;
      case 'bs': return `Balance sheet as at ${to}`;
      default: return `Flat dues as at ${to}`;
    }
  }
  /** The same table in fixed-width letters, which WhatsApp keeps in columns between ``` marks. */
  private shareText() {
    const line = (flat: string, billed: string, paid: string, due: string) => flat.padEnd(6) + billed.padStart(9) + paid.padStart(9) + due.padStart(9);
    const billed = this.foTotal('opening') + this.foTotal('advanceIn') + this.foTotal('demanded');
    const rows = this.foRows().map(r => line(r.flat.flatNo, this.f0(r.opening + r.advanceIn + r.demanded), this.f0(r.received + r.advanceIn),
      r.outstanding < 0 ? 'Adv ' + this.f0(-r.outstanding) : this.f0(r.outstanding)));
    return [`*${this.store.cfg().appTitle}*`, `Flat dues as at ${monthName(this.upto())}`, '```', line('Flat', 'Billed', 'Paid', 'Due'), ...rows,
      line('Total', this.f0(billed), this.f0(this.foTotal('received') + this.foTotal('advanceIn')), this.f0(this.foTotal('outstanding'))), '```'].join('\n');
  }

  private api = inject(ApiService);
  saving = signal(false); asOn = signal(''); busy = signal(false); saveError = signal('');
  /** Today, or the last day of an earlier year. */
  lastDay() { const t = todayIso(), r = this.store.range(); return t > r.to ? r.to : t < r.from ? r.from : t; }
  dateOk() { return this.asOn() >= this.store.range().from && this.asOn() <= this.lastDay(); }
  askSave() { this.asOn.set(this.lastDay()); this.saveError.set(''); this.saving.set(true); }
  async saveReport() {
    if (this.busy() || !this.dateOk()) return;
    this.busy.set(true); this.saveError.set('');
    try {
      await this.store.flush();   // what is still on its way to the server belongs in the report
      const rows = flatOutstanding(this.store.master()!, this.store.lines(), this.asOn()).map(r => ({
        flatNo: r.flat.flatNo, owner: r.flat.ownerName ?? '', billed: r.opening + r.advanceIn + r.demanded, paid: r.received + r.advanceIn,
        due: r.outstanding, monthsDue: Math.round(r.monthsDue * 100) / 100 }));
      if (!rows.length) throw new Error('There are no flats to save');
      const { id } = await this.api.saveDuesReport(this.asOn(), this.store.fyLabel(), rows);
      this.saving.set(false);
      this.router.navigate(['/saved-dues'], { queryParams: { id } });
    } catch (e) { this.saveError.set(e instanceof Error ? e.message : 'Could not save'); }
    finally { this.busy.set(false); }
  }

  /** Saves the table on screen, the same rows its download has, and opens the saved copy. */
  async saveTable() {
    if (this.busy()) return;
    this.busy.set(true); this.saveError.set('');
    try {
      await this.store.flush();
      const rows = await captureCsv(() => this.csv());
      if (!rows) throw new Error('There is nothing to save');
      const { id } = await this.api.saveReport(this.savedTitle(), this.store.fyLabel(), rows.map(r => r.map(c => String(c ?? ''))));
      this.router.navigate(['/saved-dues'], { queryParams: { rid: id } });
    } catch (e) { this.saveError.set(e instanceof Error ? e.message : 'Could not save'); }
    finally { this.busy.set(false); }
  }
  /** What Saved reports is filtered to when opened from this report. */
  savedKind() { return ({ menu: '', ledger: 'Statement:', tb: 'Trial balance', pl: 'Income and expenditure', bs: 'Balance sheet', fo: 'dues' })[this.tab()]; }
  /** The name it is listed under, with the period it covers. */
  private savedTitle() {
    const to = monthName(this.upto()), since = (m: string) => m ? `${monthName(m)} to ` : 'to ';
    switch (this.tab()) {
      case 'ledger': {
        const from = this.nav.lgFrom(), until = this.nav.lgTo();
        return this.heading() + (from || until ? ` (${from ? monthName(from) : 'start'} to ${until ? monthName(until) : 'year end'})` : ` (${this.store.fyLabel()})`);
      }
      case 'tb': return `Trial balance ${since(this.nav.tbFrom())}${to}`;
      case 'pl': return `Income and expenditure ${since(this.from() === this.store.range().from ? '' : this.from().slice(0, 7))}${to}`;
      default: return this.heading();
    }
  }

  private ledgerView = viewChild(Ledger);
  csv() {
    if (this.tab() === 'ledger') { this.ledgerView()?.csv(); return; }   // the ledger writes its own file
    const f = (p: number) => (p / 100).toFixed(2);
    const t = this.tab(), name = `${t}-${this.store.fyLabel()}-${this.upto()}.csv`;
    if (t === 'tb') downloadCsv(name, [['Ledger', 'Debit', 'Credit'], ...this.tb().rows.map(r => [r.ledger.name, f(r.dr), f(r.cr)]), ['Total', f(this.tb().totalDr), f(this.tb().totalCr)]]);
    if (t === 'pl') downloadCsv(name, [['Type', 'Ledger', 'Amount'],
      ...this.pl().income.flatMap(g => g.rows.map(r => ['Income', r.ledger.name, f(r.amount)])),
      ...this.pl().expense.flatMap(g => g.rows.map(r => ['Expense', r.ledger.name, f(r.amount)])),
      ['Total income', '', f(this.pl().totalIncome)], ['Total expenditure', '', f(this.pl().totalExpense)], ['Surplus', '', f(this.pl().surplus)]]);
    if (t === 'bs') downloadCsv(name, [['Side', 'Ledger', 'Amount'],
      ...this.bs().liabilities.flatMap(g => g.rows.map(r => ['Liabilities', r.ledger.name, f(r.amount)])), ['Liabilities', 'Surplus for the year', f(this.bs().surplus)],
      ['Liabilities', 'Total', f(this.bs().totalLiabilities)],
      ...this.bs().assets.flatMap(g => g.rows.map(r => ['Assets', r.ledger.name, f(r.amount)])), ['Assets', 'Total', f(this.bs().totalAssets)]]);
    if (t === 'fo') downloadCsv(name, [['Flat', 'Owner', 'Opening (+Dr / -Cr)', 'Demand', 'Paid', 'Outstanding (+Dr / -Cr)'],
      ...this.foRows().map(r => [r.flat.flatNo, r.flat.ownerName, f(r.opening + r.advanceIn), f(r.demanded), f(r.received + r.advanceIn), f(r.outstanding)])]);
  }
}
