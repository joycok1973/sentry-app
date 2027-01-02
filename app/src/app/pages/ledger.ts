import { Component, computed, inject, model, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Store } from '../core/store.service';
import { buildStatement, payments, StmtRow } from '../core/statement';
import { Matches } from '../core/matches.service';
import { applyStatus } from '../core/reconcile';
import { FlatStatement, flatStatementCsv, flatStatementTitle, StatementTab } from './flat-statement';
import { PaymentsList } from './payments-list';
import { downloadCsv, money, monthEnd, monthName, periodText } from '../core/utils';
import { StatementView } from './statement-view';

@Component({
  selector: 'app-ledger',
  imports: [FormsModule, StatementView, PaymentsList, FlatStatement],
  template: `
    <div>
      <label class="f">Account
        <select [ngModel]="ledger()" (ngModelChange)="ledger.set($event); flat.set(''); from.set(''); to.set('')">
          @for (g of groups(); track g.label) {
            <optgroup [label]="g.label">@for (l of g.items; track l.id) { <option [value]="l.id">{{ l.name }}</option> }</optgroup>
          }
        </select>
      </label>
      @if (isFlatLedger()) {
        <label class="f">Flat
          <select [ngModel]="flat()" (ngModelChange)="flat.set($event); extra.set([])">
            <option value="">All flats</option>
            @for (f of store.flatsList(); track f.id) { <option [value]="f.flatNo">{{ f.flatNo }}@if (f.ownerName) { — {{ f.ownerName }} }</option> }
          </select>
        </label>
      }
      @if (isMmc() && flat()) {
        <div class="row-btns" style="flex-wrap:wrap;align-items:center;margin-bottom:12px">
          @for (f of flats().slice(1); track f) { <button type="button" class="btn small ghost" (click)="drop(f)" [attr.aria-label]="'Remove flat ' + f">{{ f }} ✕</button> }
          @if (adding()) {
            <select class="in" aria-label="Add another flat" (change)="add($any($event.target).value)">
              <option value="">Choose the flat to add…</option>
              @for (f of store.flatsList(); track f.id) { @if (!flats().includes(f.flatNo)) { <option [value]="f.flatNo">{{ f.flatNo }} {{ f.ownerName }}</option> } }
            </select>
          } @else { <button type="button" class="btn small ghost" (click)="adding.set(true)">+ Add flat</button> }
        </div>
      }
      <div class="row-btns" style="margin-bottom:12px">
        <select class="in" style="flex:1" [ngModel]="from()" (ngModelChange)="from.set($event)">
          <option value="">From FY start</option>
          @for (m of store.months(); track m) { <option [value]="m">From {{ mn(m) }}</option> }
        </select>
        <select class="in" style="flex:1" [ngModel]="to()" (ngModelChange)="to.set($event)">
          <option value="">To FY end</option>
          @for (m of store.months(); track m) { <option [value]="m">To {{ mn(m) }}</option> }
        </select>
      </div>
      @if (flatView()) {
        <app-flat-statement [st]="st()" [paid]="paid()" [flats]="flats()" [year]="store.fyLabel()" [owner]="owner()"
          [(tab)]="tab" (rowClick)="entry.emit($event)" />
      } @else {
        <p class="muted" style="margin:0 0 8px">{{ store.cfg().appTitle }} · {{ store.ledgerName(ledger()) }}@if (flat()) { · Flat {{ flat() }} } · {{ store.fyLabel() }}</p>
        @if (isMmc()) {
          <div class="seg" style="margin-bottom:12px">
            <button type="button" [class.on]="tab() === 'statement'" (click)="tab.set('statement')">Statement</button>
            <button type="button" [class.on]="tab() === 'payments'" (click)="tab.set('payments')">Payments</button>
          </div>
        }
        @if (showPayments()) { <app-payments-list [rows]="paid()" /> }
        @else { <app-statement-view [st]="st()" [showFlat]="isFlatLedger() && !flat()" (rowClick)="entry.emit($event)" /> }
      }
    </div>
  `,
})
export class Ledger {
  store = inject(Store);
  mn = monthName;
  ledger = model('BANK'); flat = model(''); from = model(''); to = model('');
  entry = output<StmtRow>();

  groups = computed(() => {
    const names: Record<string, string> = { asset: 'Assets', liability: 'Liabilities', fund: 'Funds', income: 'Income', expense: 'Expenses' };
    const ls = this.store.master()!.ledgers.filter(l => !l.deleted);
    return ['asset', 'liability', 'fund', 'income', 'expense'].map(t => ({ label: names[t], items: ls.filter(l => l.type === t) })).filter(g => g.items.length);
  });
  isFlatLedger = computed(() => !!this.store.ledgerMap().get(this.ledger())?.isFlatLedger);
  private range = computed(() => ({
    // MMC dues entered with an earlier date are shown as rows, not folded into the opening balance
    from: this.from() ? this.from() + '-01' : this.ledger() === 'MAINT_RECV' ? '0000-01-01' : this.store.range().from,
    to: this.to() ? monthEnd(this.to()) : this.store.range().to,
  }));
  matches = inject(Matches);
  private plain = computed(() => buildStatement(this.store.lines(), this.ledger(), this.range().from, this.range().to, this.flats().length ? this.flats() : undefined));
  st = computed(() => (this.flatView() ? applyStatus(this.plain(), this.store.lines(), this.flats(), this.store.range().to, this.matches.all(), money) : this.plain()));
  constructor() { this.matches.load(); }

  isMmc = computed(() => this.ledger() === 'MAINT_RECV');
  tab = signal<StatementTab>('statement');
  /** The maintenance of chosen flats: laid out as the flat statement everywhere. */
  flatView = computed(() => this.isMmc() && this.flats().length > 0);
  owner = computed(() => this.store.flatsList().find(f => f.flatNo === this.flat())?.ownerName ?? '');
  /** The heading of a flat statement; other accounts are headed by Reports. */
  title() { return this.flatView() ? flatStatementTitle(this.flats(), this.tab()) : ''; }
  showPayments = computed(() => this.isMmc() && this.tab() === 'payments');
  extra = signal<string[]>([]); adding = signal(false);
  /** The flat chosen and any added to it; none means all flats. */
  flats = computed(() => (this.flat() && this.isFlatLedger() ? [this.flat(), ...this.extra().filter(f => f !== this.flat())] : []));
  add(flat: string) { if (flat) this.extra.update(f => [...f, flat]); this.adding.set(false); }
  drop(flat: string) { this.extra.update(f => f.filter(x => x !== flat)); }
  paid = computed(() => payments(this.store.lines(), this.flats().length ? this.flats() : this.store.flatsList().map(f => f.flatNo), this.range().from, this.range().to));

  print() { window.print(); }
  /** The months picked; without them the year so far, starting earlier when older dues are listed. */
  period() {
    const first = this.st().rows[0]?.date, start = this.store.range().from;
    return periodText(this.from() ? this.range().from : first && first < start ? first : start, this.to() && this.range().to < this.store.lastDay() ? this.range().to : this.store.lastDay());
  }
  csv() {
    const f = (p: number) => (p / 100).toFixed(2), s = this.st();
    if (this.flatView()) { flatStatementCsv(this.tab(), this.flats(), this.store.fyLabel(), s, this.paid()); return; }
    if (this.showPayments()) {
      downloadCsv(`payments-${this.store.fyLabel()}.csv`, [
        ['Date', 'Reference', 'Bank entry', 'Flat', 'Amount'],
        ...this.paid().map(p => [p.date, p.reference, p.narration, p.flats.join(', '), f(p.amount)]),
        ['', '', 'Total paid', '', f(this.paid().reduce((t, p) => t + p.amount, 0))],
      ]);
      return;
    }
    downloadCsv(`statement-${this.ledger()}${this.flat() ? '-' + this.flat() : ''}-${this.store.fyLabel()}.csv`, [
      ['Date', 'Reference', 'Narration', 'Contra account', 'Flat', 'Debit', 'Credit', 'Balance (+Dr / -Cr)'],
      ['', '', 'Opening balance b/f', '', '', '', '', f(s.opening)],
      ...s.rows.map(r => [r.date, r.reference, r.narration, this.store.ledgerName(r.contraId), r.flatNo ?? '', f(r.dr), f(r.cr), f(r.run)]),
      ['', '', 'Totals', '', '', f(s.totalDr), f(s.totalCr), f(s.closing)],
    ]);
  }
}
