import { Component, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ReportNav, ReportTab } from '../core/report-nav';
import { StmtRow } from '../core/statement';
import { tableImage } from '../core/table-image';
import { AppBar, Sheet } from '../ui';
import { ApiService } from '../core/api.service';
import { Ledger } from './ledger';
import { Store } from '../core/store.service';
import { balanceSheet, flatOutstanding, incomeExpenditure, trialBalance } from '../core/ledger-engine';
import { downloadCsv, money, monthEnd, monthName, todayIso } from '../core/utils';


@Component({
  selector: 'app-reports',
  imports: [AppBar, FormsModule, RouterLink, Ledger, Sheet],
  template: `
    <app-bar title="Reports" [backFn]="nav.canBack() ? stepBack : undefined">
      <button type="button" class="round-btn" (click)="csv()" aria-label="Download CSV" title="Download CSV"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 11l5 5 5-5M5 20h14"/></svg></button>
      <button type="button" class="round-btn" (click)="print()" aria-label="Print" title="Print"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 9V4h10v5M7 18H4v-7a2 2 0 012-2h12a2 2 0 012 2v7h-3M7 14h10v6H7z"/></svg></button>
      @if (tab()==='fo') { <button type="button" class="round-btn" (click)="share()" aria-label="Share" title="Share"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.6 10.6l6.8-4M8.6 13.4l6.8 4M9 12a3 3 0 11-6 0 3 3 0 016 0zM21 5a3 3 0 11-6 0 3 3 0 016 0zM21 19a3 3 0 11-6 0 3 3 0 016 0z"/></svg></button> }
      @if (tab()==='fo') { <button type="button" class="round-btn" (click)="copy()" aria-label="Copy" [title]="copied() ? 'Copied' : 'Copy'"><svg viewBox="0 0 24 24" aria-hidden="true">@if (copied()) { <svg:path d="M5 13l4 4L19 7"/> } @else { <svg:path d="M9 9h10v11H9zM5 15V4h10"/> }</svg></button> }
    </app-bar>
    <div class="page">
      <div class="row-btns" style="margin-bottom:8px;align-items:center">
        <span class="muted" style="font-size:12.5px">Tap an account name, flat or narration to open it</span>
      </div>
      <div class="seg">
        <button [class.on]="tab()==='ledger'" (click)="tab.set('ledger')">Ledger</button>
        <button [class.on]="tab()==='tb'" (click)="tab.set('tb')">Trial Bal.</button>
        <button [class.on]="tab()==='pl'" (click)="tab.set('pl')">P&amp;L</button>
        <button [class.on]="tab()==='bs'" (click)="tab.set('bs')">Bal. Sheet</button>
        <button [class.on]="tab()==='fo'" (click)="tab.set('fo')">Flats Due</button>
      </div>
      @if (tab()==='ledger') { <app-ledger [(ledger)]="nav.lgLedger" [(flat)]="nav.lgFlat" [(from)]="nav.lgFrom" [(to)]="nav.lgTo" (entry)="openEntry($event)" /> } @else {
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
          <label style="display:flex;gap:6px;align-items:center;white-space:nowrap"><input type="checkbox" [ngModel]="pendingOnly()" (ngModelChange)="pendingOnly.set($event)"> Pending only</label>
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
          <div class="row-btns bottom-bar">
            @if (store.perm() !== 'read') { <button type="button" class="btn" (click)="askSave()">Save report</button> }
            <a class="btn ghost" routerLink="/saved-dues">Saved reports</a>
          </div>
        }
      }
      }
    </div>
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
    else if (r.ref === 'flatdue') this.router.navigate(['/old-dues'], { queryParams: { id: r.refId } });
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

  // ---------- sharing what Flats Due shows ----------
  private preparing = false;
  /**
   * The table on screen. A phone or tablet hands a picture of it to its share list; a computer opens WhatsApp with it
   * typed in as text (a link cannot carry a picture), leaving only the contact to choose.
   */
  async share() {
    if (!this.handheld()) { window.open(`https://wa.me/?text=${encodeURIComponent(this.shareText())}`, '_blank', 'noopener'); return; }
    if (this.preparing) return;
    this.preparing = true;
    try {
      const title = `Flat dues as at ${monthName(this.upto())}`;
      const picture = await this.picture();
      await this.send(new File([picture], `flat-dues-${this.upto()}.png`, { type: 'image/png' }), `${this.store.cfg().appTitle}: ${title}`);
    } catch (e) { alert(e instanceof Error ? e.message : 'Could not share'); }
    finally { this.preparing = false; }
  }
  /** Phones and tablets; an iPad calls itself a Mac but has a touch screen. */
  private handheld() {
    const ua = navigator.userAgent;
    return !!(navigator as { userAgentData?: { mobile?: boolean } }).userAgentData?.mobile
      || /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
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
  copied = signal(false);
  /** The table on screen as a picture. */
  private picture(): Promise<Blob> {
    const rows = this.foRows(), owners = rows.some(r => r.flat.ownerName);
    const billed = this.foTotal('opening') + this.foTotal('advanceIn') + this.foTotal('demanded');
    return tableImage({
      title: this.store.cfg().appTitle, subtitle: `Flat dues as at ${monthName(this.upto())}`,
      columns: [{ head: 'Flat', width: 90 }, ...(owners ? [{ head: 'Owner', width: 180 }] : []),
        { head: 'Billed', width: 120, right: true }, { head: 'Paid', width: 120, right: true }, { head: 'Due', width: 120, right: true }],
      rows: rows.map(r => [{ text: r.flat.flatNo }, ...(owners ? [{ text: r.flat.ownerName || '—' }] : []),
        { text: this.f0(r.opening + r.advanceIn + r.demanded) }, { text: this.f0(r.received + r.advanceIn) },
        r.outstanding > 0 ? { text: this.f0(r.outstanding), note: `${r.monthsDue.toFixed(1)} mo`, color: '--out' }
          : { text: r.outstanding < 0 ? 'Adv ' + this.f0(-r.outstanding) : this.f0(0) }]),
      total: [{ text: 'Total' }, ...(owners ? [{ text: '' }] : []), { text: this.f0(billed) },
        { text: this.f0(this.foTotal('received') + this.foTotal('advanceIn')) }, { text: this.f0(this.foTotal('outstanding')) }],
    });
  }
  /** Puts the picture of the table on the clipboard, to paste anywhere that takes pictures. */
  async copy() {
    try {
      // the picture is handed over while still being made, so the browser still counts this as the user's click
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': this.picture() })]);
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 2000);
    } catch {   // an older browser, or a page without HTTPS
      this.save(new File([await this.picture()], `flat-dues-${this.upto()}.png`, { type: 'image/png' }));
      alert('This browser cannot copy pictures, so it was saved to Downloads instead.');
    }
  }
  private save(file: File) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file); a.download = file.name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }
  private async send(file: File, title: string) {
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], title }); return; }
      catch (e) { if ((e as Error).name === 'AbortError') return; }   // closed without choosing
    }
    // no share list here (an older browser, or a page without HTTPS): save the picture instead
    this.save(file);
    alert('This device cannot share from here, so the picture was saved to Downloads. Attach it in WhatsApp or email.');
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

  private ledgerView = viewChild(Ledger);
  print() { window.print(); }
  csv() {
    if (this.tab() === 'ledger') { this.ledgerView()?.csv(); return; }   // the ledger writes its own file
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
      ...this.foRows().map(r => [r.flat.flatNo, r.flat.ownerName, f(r.opening + r.advanceIn), f(r.demanded), f(r.received + r.advanceIn), f(r.outstanding)])]);
  }
}
