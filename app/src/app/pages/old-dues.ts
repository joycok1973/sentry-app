import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { AppBar, Sheet } from '../ui';
import { Store } from '../core/store.service';
import { FlatDue } from '../core/models';
import { dispDate, money, paiseToRupees, rupeesToPaise, uuid } from '../core/utils';

/** Arrears and advances brought forward from before the books started, entered date-wise per flat. */
@Component({
  selector: 'app-old-dues',
  imports: [AppBar, Sheet, FormsModule],
  template: `
    <app-bar title="Pending MMC (Opening)" [back]="true">
      @if (store.canEdit()) { <button class="icon-btn" (click)="add()" aria-label="Add entry">＋</button> }
    </app-bar>
    <div class="page">
      <div class="grid2" style="margin-bottom:12px">
        <div class="stat"><div class="k">Total pending MMC</div><div class="v out">{{ fmt(total()) }}</div></div>
        <div class="stat"><div class="k">Records</div><div class="v">{{ rows().length }}</div></div>
      </div>
      <p class="muted" style="margin:0 0 8px;font-size:12.5px">Pending MMC (or advances) of each flat from before this app was used. Each record has its own date, reference and narration and shows on the flat's statement.</p>
      @if (store.canEdit()) {
        <div class="row-btns" style="margin-bottom:12px">
          <button class="btn small" style="flex:1" (click)="add()">＋ Add entry</button>
          <button class="btn small ghost" style="flex:1" (click)="openMonths()">＋ Several months</button>
        </div>
      }
      <select class="in" style="margin-bottom:12px" [ngModel]="flatFilter()" (ngModelChange)="flatFilter.set($event)">
        <option value="">All flats</option>
        @for (f of store.flatsList(); track f.id) { <option [value]="f.flatNo">{{ f.flatNo }}@if (f.ownerName) { — {{ f.ownerName }} }</option> }
      </select>

      <div class="list only-m">
        @for (d of rows(); track d.id) {
          <div class="item" (click)="edit(d)">
            <div class="main"><div class="t">Flat {{ d.flatNo }}@if (d.narration) { <span class="muted"> · {{ d.narration }}</span> }</div>
              <div class="s">{{ dd(d.date) }}@if (d.reference) { · {{ d.reference }} }</div></div>
            <div class="amt" [class.out]="d.amount>0" [class.in]="d.amount<0">{{ d.amount<0 ? 'Adv ' + fmt(-d.amount) : fmt(d.amount) }}</div>
          </div>
        } @empty { <div class="empty">No pending MMC entered.</div> }
      </div>
      <div class="only-d" style="overflow-x:auto">
        <table class="tbl">
          <thead><tr><th>Flat</th><th>Date</th><th>Reference</th><th>Narration</th><th class="num">Debit (due)</th><th class="num">Credit (advance)</th></tr></thead>
          <tbody>
            @for (d of rows(); track d.id) {
              <tr class="click" (click)="edit(d)"><td><b>{{ d.flatNo }}</b></td><td style="white-space:nowrap">{{ dd(d.date) }}</td><td>{{ d.reference }}</td><td>{{ d.narration }}</td>
                <td class="num">{{ d.amount>0 ? fmt(d.amount) : '' }}</td><td class="num">{{ d.amount<0 ? fmt(-d.amount) : '' }}</td></tr>
            } @empty { <tr><td colspan="6" class="muted" style="text-align:center">No pending MMC entered.</td></tr> }
          </tbody>
          <tfoot><tr style="background:var(--bg)"><td colspan="4"><b>Net due</b></td><td class="num" colspan="2"><b>{{ fmt(total()) }}</b></td></tr></tfoot>
        </table>
      </div>
    </div>

    @if (form()) {
      <app-sheet (closed)="form.set(false)">
        <h2 style="font-size:17px;margin-bottom:12px">{{ editId() ? 'Edit' : 'Add' }} pending MMC</h2>
        <label class="f">Flat
          <select [ngModel]="flatNo()" (ngModelChange)="flatNo.set($event)" [disabled]="!!editId()">
            <option value="">Select flat…</option>
            @for (f of store.flatsList(); track f.id) { <option [value]="f.flatNo">{{ f.flatNo }}@if (f.ownerName) { — {{ f.ownerName }} }</option> }
          </select></label>
        <div class="seg">
          <button [class.on]="kind()==='due'" (click)="kind.set('due')">Due (flat owes)</button>
          <button [class.on]="kind()==='adv'" (click)="kind.set('adv')">Advance paid</button>
        </div>
        <label class="f">Date<input type="date" [ngModel]="date()" (ngModelChange)="date.set($event)"></label>
        <label class="f">Amount (₹)<input type="number" inputmode="decimal" step="0.01" [ngModel]="amount()" (ngModelChange)="amount.set($event)"></label>
        <label class="f">Reference<input [ngModel]="reference()" (ngModelChange)="reference.set($event)" placeholder="e.g. Bill no. / receipt no."></label>
        <label class="f">Narration<input [ngModel]="narration()" (ngModelChange)="narration.set($event)" placeholder="e.g. Maintenance Jan–Mar 2026"></label>
        @if (err()) { <div class="banner err">{{ err() }}</div> }
        <div class="row-btns">
          <button class="btn" style="flex:1" (click)="save()">Save</button>
          @if (editId()) { <button class="btn danger" (click)="del()">Delete</button> }
        </div>
      </app-sheet>
    }

    @if (monthsForm()) {
      <app-sheet (closed)="monthsForm.set(false)">
        <h2 style="font-size:17px;margin-bottom:6px">Several months</h2>
        <p class="muted" style="margin-top:0">Creates one record per month, so each pending month shows separately.</p>
        <label class="f">Flat
          <select [ngModel]="flatNo()" (ngModelChange)="flatNo.set($event); setDefaultAmt()">
            <option value="">Select flat…</option>
            @for (f of store.flatsList(); track f.id) { <option [value]="f.flatNo">{{ f.flatNo }}@if (f.ownerName) { — {{ f.ownerName }} }</option> }
          </select></label>
        <label class="f">From month<input type="month" [ngModel]="mFrom()" (ngModelChange)="mFrom.set($event)"></label>
        <label class="f">To month<input type="month" [ngModel]="mTo()" (ngModelChange)="mTo.set($event)"></label>
        <label class="f">Amount per month (₹)<input type="number" inputmode="decimal" step="0.01" [ngModel]="amount()" (ngModelChange)="amount.set($event)"></label>
        <p class="muted">{{ monthList().length }} record(s) × ₹{{ fmt(amtPaise()) }} = ₹{{ fmt(monthList().length * amtPaise()) }}</p>
        @if (err()) { <div class="banner err">{{ err() }}</div> }
        <button class="btn block" (click)="saveMonths()">Create records</button>
      </app-sheet>
    }
  `,
})
export class OldDues {
  store = inject(Store);
  fmt = money; dd = dispDate;
  flatFilter = signal('');
  form = signal(false); monthsForm = signal(false); editId = signal(''); err = signal('');
  flatNo = signal(''); kind = signal<'due' | 'adv'>('due'); date = signal(''); amount = signal<number | null>(null);
  reference = signal(''); narration = signal(''); mFrom = signal(''); mTo = signal('');

  rows = computed(() => (this.store.fy()?.flatDues ?? []).filter(d => !d.deleted && (!this.flatFilter() || d.flatNo === this.flatFilter()))
    .sort((a, b) => a.flatNo.localeCompare(b.flatNo, undefined, { numeric: true }) || a.date.localeCompare(b.date)));
  total = computed(() => this.rows().reduce((s, d) => s + d.amount, 0));
  amtPaise = computed(() => rupeesToPaise(this.amount() ?? 0));
  monthList = computed(() => {
    const out: string[] = []; let [y, m] = this.mFrom().split('-').map(Number); const [ty, tm] = this.mTo().split('-').map(Number);
    if (!y || !ty) return out;
    while ((y < ty || (y === ty && m <= tm)) && out.length < 60) { out.push(`${y}-${String(m).padStart(2, '0')}`); if (++m > 12) { m = 1; y++; } }
    return out;
  });

  /** Last day of the previous financial year, e.g. 2026-03-31 for FY 2026-27. */
  prevFyEnd() {
    const [y, m, d] = this.store.range().from.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
  }

  constructor() {
    const id = inject(ActivatedRoute).snapshot.queryParamMap.get('id');   // coming from a ledger row in Reports
    const d = id ? this.store.fy()?.flatDues.find(x => x.id === id) : undefined;
    if (d) this.edit(d);
  }

  add() {
    this.editId.set(''); this.flatNo.set(this.flatFilter()); this.kind.set('due'); this.date.set(this.prevFyEnd()); this.amount.set(null);
    this.reference.set(''); this.narration.set(''); this.err.set(''); this.form.set(true);
  }
  edit(d: FlatDue) {
    if (!this.store.canEdit()) return;
    this.editId.set(d.id); this.flatNo.set(d.flatNo); this.kind.set(d.amount >= 0 ? 'due' : 'adv'); this.date.set(d.date);
    this.amount.set(paiseToRupees(Math.abs(d.amount))); this.reference.set(d.reference); this.narration.set(d.narration);
    this.err.set(''); this.form.set(true);
  }
  save() {
    const amt = this.amtPaise();
    if (!this.flatNo() || !this.date() || amt <= 0) { this.err.set('Choose the flat, date and a positive amount'); return; }
    const old = this.editId() ? this.store.fy()!.flatDues.find(x => x.id === this.editId()) : undefined;
    this.store.saveFlatDue({
      id: this.editId() || uuid(), flatNo: this.flatNo(), date: this.date(), reference: this.reference().trim(), narration: this.narration().trim(),
      amount: this.kind() === 'due' ? amt : -amt, rev: old?.rev ?? 0, updatedAt: '', updatedBy: '',
    });
    this.form.set(false);
  }
  del() { this.store.removeFlatDue(this.editId()); this.form.set(false); }

  openMonths() { this.flatNo.set(this.flatFilter()); this.mFrom.set(''); this.mTo.set(''); this.setDefaultAmt(); this.err.set(''); this.monthsForm.set(true); }
  setDefaultAmt() { const f = this.store.flatsList().find(x => x.flatNo === this.flatNo()); this.amount.set(paiseToRupees(f?.monthlyMaintenance ?? 375000)); }
  saveMonths() {
    if (!this.flatNo() || !this.monthList().length || this.amtPaise() <= 0) { this.err.set('Choose the flat, the months and the amount'); return; }
    for (const mo of this.monthList()) {
      this.store.saveFlatDue({ id: uuid(), flatNo: this.flatNo(), date: mo + '-01', reference: '', narration: 'Maintenance ' + mo, amount: this.amtPaise(), rev: 0, updatedAt: '', updatedBy: '' });
    }
    this.monthsForm.set(false);
  }
}
