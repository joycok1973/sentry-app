import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { AppBar, Sheet } from '../ui';
import { Store } from '../core/store.service';
import { money, paiseToRupees, rupeesToPaise, downloadCsv } from '../core/utils';
import { ShareButtons } from '../core/share-buttons';

/** One opening figure per flat: what it owed, or had paid in advance, at the start of the year. */
@Component({
  selector: 'app-old-dues',
  imports: [AppBar, Sheet, FormsModule, ShareButtons],
  template: `
    <app-bar title="Pending MMC (Opening)" [back]="true">
      <button type="button" class="round-btn" (click)="csv()" aria-label="Download CSV" title="Download CSV"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 11l5 5 5-5M5 20h14"/></svg></button>
      <app-share [csv]="shareRows" [heading]="'Pending MMC (opening)'" />
      @if (store.canEdit()) { <button class="round-btn" (click)="add()" aria-label="Add"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></button> }
    </app-bar>
    <div class="page">
      <div class="banner">Pending or advance MMC of each flat at the start of <b>{{ store.fyLabel() }}</b> ({{ store.range().from }}). Tap <b>＋</b> to add a flat, or tap a flat to change it.</div>
      @if (store.canEdit() && store.datedDues().length) {
        <div class="banner">{{ store.datedDues().length }} dated record(s) from before can be added up into one figure per flat.
          <div style="margin-top:8px"><button class="btn small" (click)="combine()">Combine into one figure</button></div></div>
      }
      @if (msg()) { <div class="banner ok">{{ msg() }}</div> }

      @if (rows().length) {
        <input class="in" style="margin-bottom:12px" type="search" placeholder="Search flat or owner" aria-label="Search flat or owner" [ngModel]="query()" (ngModelChange)="query.set($event)">
        <div class="card"><table class="tbl"><tbody>
          <tr><td>Total pending ({{ countDue() }} flats)</td><td class="num out"><b>{{ fmt(totalDue()) }}</b></td></tr>
          <tr><td>Total advance ({{ rows().length - countDue() }} flats)</td><td class="num in"><b>{{ fmt(totalAdv()) }}</b></td></tr>
        </tbody></table></div>
      }
      <div class="list">
        @for (r of shown(); track r.flat.id) {
          <div class="item" (click)="edit(r.flat.flatNo)">
            <div class="main"><div class="t">{{ r.flat.flatNo }}@if (r.flat.ownerName) { <span class="muted"> · {{ r.flat.ownerName }}</span> }</div>
              <div class="s">{{ r.amount > 0 ? 'Pending' : 'Advance' }}</div></div>
            <div class="amt" [class.out]="r.amount > 0" [class.in]="r.amount < 0">{{ fmt(abs(r.amount)) }}</div>
          </div>
        } @empty {
          <div class="empty">{{ rows().length ? 'No flat matches.' : 'No pending or advance MMC entered for this year.' }}</div>
        }
      </div>
    </div>

    @if (open()) {
      <app-sheet (closed)="open.set(false)">
        <h2 style="font-size:17px;margin-bottom:12px">{{ flatNo() && amountOf(flatNo()) ? 'Edit' : 'Add' }} pending / advance</h2>
        @if (flatNo()) {
          <p style="margin:0 0 12px">Flat <b>{{ flatNo() }}</b>@if (owner()) { · {{ owner() }} }
            @if (picking()) { · <a (click)="flatNo.set('')"><b>Change</b></a> }</p>
          <label class="f">Type
            <select [ngModel]="sign()" (ngModelChange)="sign.set($event)">
              <option [ngValue]="1">Pending (the flat owes)</option>
              <option [ngValue]="-1">Advance (paid ahead)</option>
            </select>
          </label>
          <label class="f">Amount ₹<input type="number" inputmode="decimal" min="0" step="0.01" [ngModel]="amount()" (ngModelChange)="amount.set($event)" (keyup.enter)="save()"></label>
          <button class="btn block" [disabled]="!(amount()! > 0) || !store.canEdit()" (click)="save()">Save</button>
          @if (amountOf(flatNo()) && store.canEdit()) { <button class="btn ghost block" style="margin-top:10px" (click)="remove()">Remove</button> }
        } @else {
          <label class="f">Flat<input autocomplete="off" placeholder="Type a flat number or owner" [ngModel]="find()" (ngModelChange)="find.set($event)"></label>
          <div class="list">
            @for (f of matches(); track f.id) {
              <div class="item" (click)="choose(f.flatNo)"><div class="main"><div class="t">{{ f.flatNo }}@if (f.ownerName) { <span class="muted"> · {{ f.ownerName }}</span> }</div>
                @if (amountOf(f.flatNo); as a) { <div class="s">{{ a > 0 ? 'Pending' : 'Advance' }} {{ fmt(abs(a)) }}</div> }</div>›</div>
            } @empty { <div class="empty">No flat matches.</div> }
          </div>
          @if (more() > 0) { <p class="muted">{{ more() }} more: type to narrow the list.</p> }
        }
      </app-sheet>
    }
  `,
})
export class OldDues {
  shareRows = () => this.csv();
  store = inject(Store);
  fmt = money; abs = Math.abs;
  msg = signal(''); query = signal('');
  open = signal(false); picking = signal(false); flatNo = signal(''); find = signal('');
  sign = signal<1 | -1>(1); amount = signal<number | null>(null);

  private all = computed(() => this.store.flatsList().map(flat => ({ flat, amount: this.store.flatOpening(flat.flatNo) })));
  /** Only the flats that have a figure. */
  rows = computed(() => this.all().filter(r => r.amount !== 0));
  shown = computed(() => this.rows().filter(r => this.matching(r.flat, this.query())));
  countDue = computed(() => this.rows().filter(r => r.amount > 0).length);
  totalDue = computed(() => this.rows().reduce((s, r) => s + Math.max(0, r.amount), 0));
  totalAdv = computed(() => this.rows().reduce((s, r) => s + Math.max(0, -r.amount), 0));
  private found = computed(() => this.store.flatsList().filter(f => this.matching(f, this.find())));
  matches = computed(() => this.found().slice(0, 8));
  more = computed(() => this.found().length - this.matches().length);
  owner = computed(() => this.store.flatsList().find(f => f.flatNo === this.flatNo())?.ownerName ?? '');

  constructor() {
    // coming from a ledger row of an older dated record: open that flat
    const id = inject(ActivatedRoute).snapshot.queryParamMap.get('id');
    const due = id ? this.store.datedDues().find(d => d.id === id) : undefined;
    if (due) this.edit(due.flatNo);
  }

  private matching(f: { flatNo: string; ownerName?: string }, q: string) {
    return `${f.flatNo} ${f.ownerName ?? ''}`.toLowerCase().includes(q.trim().toLowerCase());
  }
  amountOf(flatNo: string) { return this.store.flatOpening(flatNo); }

  add() { this.msg.set(''); this.picking.set(true); this.find.set(''); this.flatNo.set(''); this.open.set(true); }
  edit(flatNo: string) { this.msg.set(''); this.picking.set(false); this.choose(flatNo); this.open.set(true); }
  /** Shows the flat's current figure, so adding one that already has it edits it. */
  choose(flatNo: string) {
    const a = this.amountOf(flatNo);
    this.flatNo.set(flatNo); this.sign.set(a < 0 ? -1 : 1); this.amount.set(a ? paiseToRupees(Math.abs(a)) : null);
  }

  async save() {
    const value = this.amount();
    if (!(value! > 0) || !this.store.canEdit()) return;
    this.store.setFlatOpening(this.flatNo(), this.sign() * rupeesToPaise(value!));
    const flat = this.flatNo();
    this.open.set(false);
    if (await this.store.settled()) this.msg.set(`Flat ${flat} saved.`);
  }
  async remove() {
    if (!confirm(`Remove the opening figure of flat ${this.flatNo()}?`)) return;
    this.store.setFlatOpening(this.flatNo(), 0);
    const flat = this.flatNo();
    this.open.set(false);
    if (await this.store.settled()) this.msg.set(`Flat ${flat} removed.`);
  }
  async combine() {
    const flats = [...new Set(this.store.datedDues().map(d => d.flatNo))];
    if (!confirm(`Add up the dated records of ${flats.length} flat(s) into one figure each? Their dates, references and narrations will no longer show.`)) return;
    for (const no of flats) this.store.setFlatOpening(no, this.store.flatOpening(no));
    if (await this.store.settled()) this.msg.set(`One figure set for ${flats.length} flat(s).`);
  }
  private rs = (p: number) => (p / 100).toFixed(2);
  csv() {
    const list = this.shown(), sum = (sign: 1 | -1) => this.rs(list.reduce((s, r) => s + Math.max(0, sign * r.amount), 0));
    downloadCsv(`pending-mmc-opening-${this.store.fyLabel()}.csv`, [
      ['Flat', 'Owner', 'Pending', 'Advance'],
      ...list.map(r => [r.flat.flatNo, r.flat.ownerName ?? '', r.amount > 0 ? this.rs(r.amount) : '', r.amount < 0 ? this.rs(-r.amount) : '']),
      ['', 'Total', sum(1), sum(-1)]]);
  }
}
