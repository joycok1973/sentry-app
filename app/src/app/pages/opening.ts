import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { AppBar, Sheet } from '../ui';
import { Store } from '../core/store.service';
import { Ledger } from '../core/models';
import { needsParty } from '../core/parties';
import { PartySelect } from '../core/party-select';
import { downloadCsv, money, paiseToRupees, rupeesToPaise, asOnText } from '../core/utils';
import { ShareButtons } from '../core/share-buttons';

/** An opening figure: debit is positive, credit negative. The key is "v:id", "f:flatNo" or empty. */
interface Figure { key: string; name: string; owner: string; net: number; }

/**
 * Every balance the year starts with, in one place: pick the account, and for a receivable or payable one (MMC
 * included) the party. Any difference goes to the General Fund.
 */
@Component({
  selector: 'app-opening',
  imports: [AppBar, Sheet, FormsModule, PartySelect, ShareButtons],
  template: `
    <app-bar title="Opening balance" [back]="true">
      <button type="button" class="round-btn" (click)="csv()" aria-label="Download CSV" title="Download CSV"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 11l5 5 5-5M5 20h14"/></svg></button>
      <app-share [csv]="shareRows" [heading]="'Opening balance'" [period]="asOn()" />
      @if (store.canEdit()) { <button class="round-btn" (click)="add()" aria-label="Add"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></button> }
    </app-bar>
    <div class="page">
      <div class="banner">Balances at the start of <b>{{ store.fyLabel() }}</b> ({{ store.range().from }}). Tap <b>＋</b> to add one, or tap a line to change it.</div>
      @if (groups().length) {
        <input class="in" style="margin-bottom:12px" type="search" placeholder="Search account, party or flat" aria-label="Search" [ngModel]="query()" (ngModelChange)="query.set($event)">
      }
      @if (shown().length) {
        <div class="card" style="padding:0;overflow-x:auto">
          <table class="tbl">
            <thead><tr><th>Account / party</th><th class="num">Debit</th><th class="num">Credit</th></tr></thead>
            <tbody>
              @for (g of shown(); track g.ledger.id) {
                @if (g.byParty) {
                  <tr><td colspan="3"><b>{{ g.ledger.name }}</b>@if (g.note) { <div class="muted" style="font-size:12px">{{ g.note }}</div> }</td></tr>
                  @for (r of g.items; track r.key) {
                    <tr [class.click]="store.canEdit()" (click)="edit(g.ledger.id, r.key)"><td style="padding-left:20px">{{ r.name }}@if (r.owner) { <div class="muted" style="font-size:12px">{{ r.owner }}</div> }</td><td class="num">{{ dr(r.net) }}</td><td class="num">{{ cr(r.net) }}</td></tr>
                  }
                } @else {
                  <tr [class.click]="store.canEdit()" (click)="edit(g.ledger.id, '')"><td><b>{{ g.ledger.name }}</b></td><td class="num">{{ dr(g.total) }}</td><td class="num">{{ cr(g.total) }}</td></tr>
                }
              }
            </tbody>
            @if (!query().trim()) {
              <tfoot>
                @if (diff()) { <tr><td>Difference to General Fund</td><td class="num">{{ dr(-diff()) }}</td><td class="num">{{ cr(-diff()) }}</td></tr> }
                <tr style="background:var(--bg)"><td><b>Total</b></td><td class="num"><b>{{ fmt(totals().debit) }}</b></td><td class="num"><b>{{ fmt(totals().credit) }}</b></td></tr>
              </tfoot>
            }
          </table>
        </div>
      } @else {
        <div class="empty">{{ groups().length ? 'Nothing matches.' : 'No opening balances entered for this year.' }}</div>
      }
    </div>

    @if (open()) {
      <app-sheet (closed)="open.set(false)">
        <h2 style="font-size:17px;margin-bottom:12px">{{ editing() ? 'Edit' : 'Add' }} opening balance</h2>
        <label class="f">Account head
          <select (change)="setAccount($any($event.target).value)" [disabled]="editing()">
            <option value="" [selected]="!account()">Select…</option>
            @for (l of ledgers(); track l.id) { <option [value]="l.id" [selected]="l.id === account()">{{ l.name }}</option> }
          </select></label>
        @if (byParty()) {
          @if (editing()) { <p style="margin:0 0 12px">Party <b>{{ party() ? store.partyName(party()) : '(no party)' }}</b></p> }
          @else { <app-party-select [value]="party()" label="Party" [account]="account()" (picked)="choose($event)" /> }
        }
        @if (account() && (!byParty() || party() || editing())) {
          <label class="f">Type
            <select (change)="sign.set(+$any($event.target).value)">
              @for (s of signs; track s) { <option [value]="s" [selected]="s === sign()">{{ label(ledger()!, s) }}</option> }
            </select></label>
          <label class="f">Amount ₹<input type="number" inputmode="decimal" min="0" step="0.01" [ngModel]="amount()" (ngModelChange)="amount.set($event)" (keyup.enter)="save()"></label>
          @if (store.canEdit()) { <button class="btn block" [disabled]="!(amount()! > 0) || needsChoice()" (click)="save()">Save</button> }
          @if (current() && store.canEdit()) { <button class="btn ghost block" style="margin-top:10px" (click)="remove()">Remove</button> }
        }
      </app-sheet>
    }
  `,
})
export class Opening {
  asOn() { return asOnText(this.store.range().from); }
  shareRows = () => this.csv();
  store = inject(Store);
  fmt = money; abs = Math.abs;
  signs = [1, -1];
  query = signal('');
  open = signal(false); editing = signal(false);
  account = signal(''); party = signal(''); sign = signal(1); amount = signal<number | null>(null);

  private balanceSheet = computed(() => this.store.master()!.ledgers.filter(l => !l.deleted && l.type !== 'income' && l.type !== 'expense'));
  /** What can be picked: untagged entries and switched-off accounts are only there if they already have a figure. */
  ledgers = computed(() => this.balanceSheet().filter(l => (l.active && l.id !== 'SUSPENSE') || l.id === this.account()));
  ledger = computed(() => this.store.ledgerMap().get(this.account()));
  /** A figure entered for a party keeps it, even if the account is no longer kept party by party. */
  byParty = computed(() => needsParty(this.ledger()) || !!this.party());

  /** The accounts that have a figure, each with its parties. */
  groups = computed(() => this.balanceSheet().map(ledger => {
    const items = this.figures(ledger), byParty = needsParty(ledger) || items.some(r => r.key);
    return { ledger, byParty, items, total: items.reduce((s, r) => s + r.net, 0), note: ledger.isFlatLedger ? this.flatNote(items) : '' };
  }).filter(g => g.items.length));
  shown = computed(() => {
    const q = this.query().trim().toLowerCase();
    return this.groups().map(g => !q || g.ledger.name.toLowerCase().includes(q) ? g : { ...g, items: g.items.filter(r => `${r.name} ${r.owner}`.toLowerCase().includes(q)) }).filter(g => g.items.length);
  });
  /** Both columns, with the difference that goes to the General Fund, so they agree. */
  totals = computed(() => {
    const nets = [...this.groups().flatMap(g => g.items.map(r => r.net)), -this.diff()];
    return { debit: nets.reduce((s, n) => s + Math.max(0, n), 0), credit: nets.reduce((s, n) => s + Math.max(0, -n), 0) };
  });
  dr = (net: number) => net > 0 ? money(net) : '';
  cr = (net: number) => net < 0 ? money(-net) : '';
  /** What the General Fund takes so that the figures listed here agree, old dated flat dues included. */
  diff = computed(() => this.groups().reduce((s, g) => s + g.total, 0));

  constructor() {
    // coming from a flat or a ledger row: open that figure
    this.store.ensurePartyAccounts();
    const q = inject(ActivatedRoute).snapshot.queryParamMap, account = q.get('account');
    if (account) this.edit(account, q.get('party') ?? '');
  }

  /** Pending and advance apart, with how many flats: the account's total only shows them netted off. */
  private flatNote(items: Figure[]) {
    const of = (label: string, list: Figure[]) => list.length ? `${label} ₹${money(Math.abs(list.reduce((s, r) => s + r.net, 0)))} (${list.length} flat${list.length > 1 ? 's' : ''})` : '';
    return [of('Pending', items.filter(r => r.net > 0)), of('Advance', items.filter(r => r.net < 0))].filter(x => x).join(' · ');
  }

  private figures(l: Ledger): Figure[] {
    const recs = (this.store.fy()?.openingBalances ?? []).filter(o => !o.deleted && o.ledgerId === l.id);
    if (!needsParty(l) && !recs.some(o => o.flatNo || o.vendorId)) {
      const net = recs.reduce((s, o) => s + o.debit - o.credit, 0);
      return net ? [{ key: '', name: l.name, owner: '', net }] : [];
    }
    const keys = new Set(recs.map(o => o.vendorId ? 'v:' + o.vendorId : o.flatNo ? 'f:' + o.flatNo : ''));
    // earlier versions kept some flats' dues as dated records, which count towards the same figure
    if (l.isFlatLedger) for (const d of this.store.datedDues()) keys.add('f:' + d.flatNo);
    const owner = (key: string) => key.startsWith('f:') ? this.store.flatsList().find(f => f.flatNo === key.slice(2))?.ownerName ?? '' : '';
    return [...keys].map(key => ({ key, name: key ? this.store.partyName(key) : '(no party)', owner: owner(key), net: this.netOf(l, key) }))
      .filter(r => r.net !== 0).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  }
  private netOf(l: Ledger, key: string): number {
    const flat = key.startsWith('f:') ? key.slice(2) : undefined, vendor = key.startsWith('v:') ? key.slice(2) : undefined;
    if (l.id === 'MAINT_RECV' && flat) return this.store.flatOpening(flat);
    const o = this.store.openingOf(l.id, flat, vendor);
    return o ? o.debit - o.credit : 0;
  }
  /** The saved figure of what is picked in the form. */
  current() { const l = this.ledger(); return l && (!this.byParty() || this.party() || this.editing()) ? this.netOf(l, this.party()) : 0; }

  label(l: Ledger, sign: number) {
    if (l.isFlatLedger || l.party === 'receivable') return sign > 0 ? 'To receive' : 'Received in advance';
    if (l.party === 'payable') return sign < 0 ? 'To pay' : 'Paid in advance';
    return sign > 0 ? 'Debit' : 'Credit';
  }

  /** A new figure on a party account has to say whose; one saved without a party can still be corrected. */
  needsChoice() { return this.byParty() && !this.party() && !this.editing(); }
  add() { this.store.ensurePartyAccounts(); this.editing.set(false); this.account.set(''); this.party.set(''); this.amount.set(null); this.open.set(true); }
  edit(account: string, key: string) { if (!this.store.canEdit()) return; this.editing.set(true); this.account.set(account); this.choose(key); this.open.set(true); }
  setAccount(id: string) { this.account.set(id); this.choose(''); }
  /** Shows the figure already entered, so adding one that exists edits it. */
  choose(key: string) {
    this.party.set(key);
    const l = this.ledger();
    if (!l) return;
    const net = !needsParty(l) || key || this.editing() ? this.netOf(l, key) : 0;
    this.sign.set(net ? Math.sign(net) : l.party === 'payable' || l.type === 'liability' || l.type === 'fund' ? -1 : 1);
    this.amount.set(net ? paiseToRupees(Math.abs(net)) : null);
  }

  private store_(net: number) {
    const key = this.party(), flat = key.startsWith('f:') ? key.slice(2) : undefined, vendor = key.startsWith('v:') ? key.slice(2) : undefined;
    if (this.account() === 'MAINT_RECV' && flat) this.store.setFlatOpening(flat, net);
    else this.store.setOpening(this.account(), flat, net > 0 ? net : 0, net < 0 ? -net : 0, vendor);
    this.open.set(false);
  }
  save() {
    if (!(this.amount()! > 0) || !this.store.canEdit() || this.needsChoice()) return;
    this.store_(this.sign() * rupeesToPaise(this.amount()!));
  }
  remove() { if (confirm('Remove this opening balance?')) this.store_(0); }

  csv() {
    const rs = (p: number) => (p / 100).toFixed(2);
    downloadCsv(`opening-balances-${this.store.fyLabel()}.csv`, [['Account', 'Party', 'Owner', 'Debit', 'Credit'],
      ...this.shown().flatMap(g => g.items.map(r => [g.ledger.name, g.byParty ? r.name : '', r.owner, r.net > 0 ? rs(r.net) : '', r.net < 0 ? rs(-r.net) : '']))]);
  }
}
