import { Component, computed, inject, signal } from '@angular/core';
import { AppBar } from '../ui';
import { Store } from '../core/store.service';
import { Matches } from '../core/matches.service';
import { autoMatch, BillMatch, reconcile, Reconciliation } from '../core/reconcile';
import { ShareButtons } from '../core/share-buttons';
import { asOnText, dispDate, downloadCsv, money } from '../core/utils';

/** Which payment paid which bill, flat by flat, for the flats where that is wanted. */
@Component({
  selector: 'app-reconcile',
  imports: [AppBar, ShareButtons],
  template: `
    <app-bar title="Reconciliation" [back]="true">
      <button type="button" class="round-btn" (click)="csv()" aria-label="Download CSV" title="Download CSV"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 11l5 5 5-5M5 20h14"/></svg></button>
      <app-share [csv]="shareRows" [heading]="heading()" [period]="period()" />
    </app-bar>
    <div class="page">
      <label class="f">Flat
        <select (change)="choose($any($event.target).value)">
          <option value="">Choose a flat…</option>
          @for (x of flats(); track x.flatNo) { <option [value]="x.flatNo" [selected]="x.flatNo === flat()">{{ x.flatNo }} · {{ x.state }}</option> }
        </select>
      </label>

      @if (flat() && tried().length) {
        <div class="jump" role="group" aria-label="Reconciled and started flats">
          @for (x of tried(); track x.flatNo) {
            <button type="button" class="chip" [class.green]="x.state === 'reconciled'" [class.warn]="x.state === 'to match'" [class.red]="x.state === 'check again'"
              [class.on]="x.flatNo === flat()" [attr.aria-pressed]="x.flatNo === flat()" [title]="x.state" (click)="choose(x.flatNo)">{{ x.flatNo }}</button>
          }
        </div>
      }
      @if (!flat()) {
        <h3 style="margin:14px 0 6px">Reconciled and started flats</h3>
        <div class="list">
          @for (x of tried(); track x.flatNo) {
            <button type="button" class="item" (click)="choose(x.flatNo)">
              <div class="main"><div class="t">Flat {{ x.flatNo }}</div><div class="s" style="white-space:normal">{{ x.unpaid ? x.unpaid + ' bill(s) unpaid' : 'All bills paid' }} · {{ x.due < 0 ? 'advance' : 'due' }} {{ fmt(abs(x.due)) }}</div></div>
              <span class="chip" [class.green]="x.state === 'reconciled'" [class.warn]="x.state === 'to match'" [class.red]="x.state === 'check again'">{{ x.state }}</span>
            </button>
          } @empty { <div class="empty">No flat has been matched yet.</div> }
        </div>
      }

      @if (r(); as r) {
        <div class="banner" [class.ok]="r.complete">{{ r.broken ? 'An entry changed after it was matched. Please check this flat again.'
          : r.complete ? (r.matches.length ? 'Reconciled. The owner sees the status of each bill.' : 'Nothing to match: no payment is waiting.') : 'Not finished: some payments are still to be matched. The owner sees no status yet.' }}
          Amount due {{ fmt(r.due) }}.</div>
        @if (store.canEdit()) {
          <div class="row-btns" style="flex-wrap:wrap;margin-bottom:12px">
            <button type="button" class="btn small" [disabled]="busy()" (click)="auto()">Auto-match oldest first</button>
            <button type="button" class="btn small ghost" [disabled]="busy() || !saved()" (click)="clear()">Clear all</button>
          </div>
        }
        @if (error()) { <div class="banner err">{{ error() }}</div> }

        <h3 style="margin:0 0 6px">1. Payment</h3>
        @if (open(r).length) {
          <label class="f">
            <select aria-label="Payment" (change)="pay.set($any($event.target).value)">
              <option value="" [selected]="!pay()">Choose a payment…</option>
              @for (p of open(r); track p.key) { <option [value]="p.key" [selected]="p.key === pay()">{{ dd(p.date) }} · {{ fmt(p.amount - p.matched) }} left · {{ p.narration }}</option> }
            </select>
          </label>
          @if (chosen(r); as p) {
            <p class="muted" style="margin:-4px 0 14px;word-break:break-word">{{ p.narration }}<br>Paid {{ fmt(p.amount) }} on {{ dd(p.date) }} · <b>{{ fmt(p.amount - p.matched) }} left</b></p>
          }
        } @else { <div class="list" style="margin-bottom:14px"><div class="empty">Every payment is matched.</div></div> }

        <h3 style="margin:0 0 6px">2. Bills it paid</h3>
        <div class="list" style="margin-bottom:14px">
          @for (b of unpaid(r); track b.key) {
            <div class="item" style="cursor:default">
              <div class="main" style="min-width:0"><div class="t" style="white-space:normal">{{ b.narration }}</div><div class="s">{{ dd(b.date) }} · {{ fmt(b.amount) }}</div></div>
              <div class="amt out">{{ fmt(b.amount - b.matched) }}</div>
              @if (store.canEdit() && pay()) { <button type="button" class="btn small ghost" [disabled]="busy()" (click)="match(b.key)">Match</button> }
            </div>
          } @empty { <div class="empty">No unpaid bills.</div> }
        </div>

        @if (r.matches.length) {
          <h3 style="margin:0 0 6px">Matched</h3>
          <div class="list">
            @for (m of r.matches; track m.payKey + m.billKey) {
              <div class="item" style="cursor:default">
                <div class="main" style="min-width:0"><div class="t" style="white-space:normal">{{ nameOf(r, m) }}</div><div class="s" style="white-space:normal;word-break:break-word">by {{ paidBy(r, m) }}</div></div>
                <div class="amt">{{ fmt(m.amount) }}</div>
                @if (store.canEdit()) { <button type="button" class="btn small ghost" [disabled]="busy()" (click)="unmatch(m)" aria-label="Undo this match">✕</button> }
              </div>
            }
          </div>
        }
      }
    </div>
  `,
  styles: 'button.item { width: 100%; background: transparent; border-width: 0 0 1px; border-style: solid; border-color: var(--line); text-align: left; }' +
    ' .jump { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 12px; } .jump .chip { border: 1px solid transparent; font-size: 13.5px; padding: 6px 12px; margin: 0; cursor: pointer; } .jump .chip.on { border-color: currentColor; font-weight: 700; }',
})
export class Reconcile {
  store = inject(Store);
  private matches = inject(Matches);
  flat = signal(''); pay = signal(''); busy = signal(false); error = signal('');
  fmt = money; dd = dispDate; abs = Math.abs;

  private of = (flatNo: string) => reconcile(this.store.lines(), flatNo, this.store.range().to, this.matches.all());
  r = computed(() => (this.flat() ? this.of(this.flat()) : null));
  /** Every flat with how far it has got. */
  flats = computed(() => this.store.flatsList().map(f => {
    const r = this.of(f.flatNo);
    const state = r.broken ? 'check again' : r.complete ? (r.matches.length ? 'reconciled' : 'nothing to match') : r.matches.length ? 'to match' : 'not started';
    return { flatNo: f.flatNo, state };
  }));
  /** The flats where matching has been done or begun. */
  tried = computed(() => {
    const started = new Set(this.matches.all().map(m => m.flatNo));
    return this.flats().filter(x => started.has(x.flatNo)).map(x => {
      const r = this.of(x.flatNo);
      return { ...x, due: r.due, unpaid: r.bills.filter(b => b.matched < b.amount).length };
    });
  });
  /** Whether anything is stored for this flat, stale matches included. */
  saved = computed(() => this.matches.all().some(m => m.flatNo === this.flat()));
  open = (r: Reconciliation) => r.payments.filter(p => p.matched < p.amount);
  chosen = (r: Reconciliation) => this.open(r).find(p => p.key === this.pay());
  unpaid = (r: Reconciliation) => r.bills.filter(b => b.matched < b.amount);
  nameOf = (r: Reconciliation, m: BillMatch) => r.bills.find(b => b.key === m.billKey)!.narration;
  paidBy(r: Reconciliation, m: BillMatch) { const p = r.payments.find(x => x.key === m.payKey)!; return `${p.narration} · ${dispDate(p.date)}`; }

  constructor() { this.matches.load(); }

  heading = () => (this.flat() ? `Reconciliation, flat ${this.flat()}` : 'Reconciliation of all flats');
  period = () => asOnText(this.store.lastDay());
  shareRows = () => this.csv();

  /** The chosen flat bill by bill, or every flat in one line each when none is chosen. */
  csv() {
    const f = (p: number) => (p / 100).toFixed(2), sum = (x: number[]) => x.reduce((s, v) => s + v, 0);
    const r = this.r();
    if (!r) {
      const all = this.flats().map(x => {
        const y = this.of(x.flatNo);
        return { ...x, billed: sum(y.bills.map(b => b.amount)), paid: sum(y.payments.map(p => p.amount)),
          matched: sum(y.matches.map(m => m.amount)), due: y.due };
      });
      const total = (k: 'billed' | 'paid' | 'matched' | 'due') => sum(all.map(x => x[k]));
      downloadCsv(`reconciliation-${this.store.lastDay()}.csv`, [
        ['Flat', 'State', 'Billed', 'Paid', 'Matched', 'Not matched', 'Balance (+Dr / -Cr)'],
        ...all.map(x => [x.flatNo, x.state, f(x.billed), f(x.paid), f(x.matched), f(x.paid - x.matched), f(x.due)]),
        ['Total', '', f(total('billed')), f(total('paid')), f(total('matched')), f(total('paid') - total('matched')), f(total('due'))],
      ]);
      return;
    }
    // Paid by is date, amount and reference, each in its own unheaded column so that they line up down the page;
    // a bill paid in parts carries on down the next lines
    const bills = r.bills.flatMap(b => {
      const by = r.matches.filter(m => m.billKey === b.key).map(m => {
        const p = r.payments.find(x => x.key === m.payKey)!;
        return [p.date, f(m.amount), p.narration];
      });
      const status = b.matched >= b.amount ? 'Paid' : b.matched ? 'Part paid' : 'Pending';
      return (by.length ? by : [['', '', '']]).map((x, i) =>
        [...(i ? ['', '', '', '', '', ''] : [b.date, b.narration, f(b.amount), f(b.matched), f(b.amount - b.matched), status]), ...x]);
    });
    const left = this.open(r), blank = ['', '', '', '', '', '', '', '', ''];
    downloadCsv(`reconciliation-${r.flatNo}-${this.store.lastDay()}.csv`, [
      ['Date', 'Bill', 'Amount', 'Paid', 'Unpaid', 'Status', 'Paid by', '', ''],
      ...bills,
      ['', 'Total', f(sum(r.bills.map(b => b.amount))), f(sum(r.bills.map(b => b.matched))), f(sum(r.bills.map(b => b.amount - b.matched))), '', '', '', ''],
      ...(left.length ? [
        blank, ['Payments still to be matched', '', '', '', '', '', '', '', ''],
        ...left.map(p => [p.date, p.narration, f(p.amount), '', '', `${money(p.amount - p.matched)} left`, '', '', '']),
      ] : []),
      blank, ['', r.due < 0 ? 'Advance' : 'Amount due', f(Math.abs(r.due)), '', '', '', '', '', ''],
    ]);
  }

  choose(flat: string) { this.flat.set(flat); this.pay.set(''); this.error.set(''); }

  match(billKey: string) {
    const r = this.r()!, pay = r.payments.find(p => p.key === this.pay()), bill = r.bills.find(b => b.key === billKey)!;
    if (!pay) return;
    const amount = Math.min(pay.amount - pay.matched, bill.amount - bill.matched);
    if (amount > 0) this.write([...r.matches, { flatNo: r.flatNo, payKey: pay.key, billKey, amount }]);
  }
  unmatch(m: BillMatch) { this.write(this.r()!.matches.filter(x => x !== m)); }
  auto() { this.write(autoMatch(this.r()!)); }
  clear() { if (confirm(`Remove all the matches of flat ${this.flat()}?`)) this.write([]); }

  private async write(matches: BillMatch[]) {
    if (this.busy()) return;
    this.busy.set(true); this.error.set('');
    try {
      await this.matches.save(this.flat(), matches);
      // a payment used up is no longer the chosen one
      if (!this.open(this.r()!).some(p => p.key === this.pay())) this.pay.set('');
    } catch (e) { this.error.set(e instanceof Error ? e.message : 'Could not save'); }
    finally { this.busy.set(false); }
  }
}
