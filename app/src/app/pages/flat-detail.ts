import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AppBar, Sheet } from '../ui';
import { Store } from '../core/store.service';
import { buildStatement, StmtRow } from '../core/statement';
import { FlatDue } from '../core/models';
import { downloadCsv, money, paiseToRupees, rupeesToPaise, uuid } from '../core/utils';
import { StatementView } from './statement-view';

@Component({
  selector: 'app-flat-detail',
  imports: [AppBar, Sheet, FormsModule, RouterLink, StatementView],
  template: `
    <app-bar [title]="'Flat ' + no" [back]="true">
      <button class="icon-btn" (click)="csv()" aria-label="Download CSV">⇩</button>
      <button class="icon-btn" (click)="print()" aria-label="Print">🖶</button>
    </app-bar>
    <div class="page">
      @if (flat(); as f) {
        <div class="hero"><div class="k">{{ f.ownerName || 'Flat ' + f.flatNo }}@if (f.tenantName) { · tenant {{ f.tenantName }} }</div>
          <div class="v">₹{{ fmt(abs(st().closing)) }}</div>
          <div class="k">{{ st().closing > 0 ? 'outstanding' : st().closing < 0 ? 'advance' : 'nothing due' }}</div></div>
      }
      <div class="row-btns" style="margin-bottom:12px">
        @if (store.canEdit()) { <button class="btn small" style="flex:1" (click)="add()">＋ Arrears / advance entry</button> }
        <a class="btn small ghost" [routerLink]="['/statement']" [queryParams]="{ ledger: 'MAINT_RECV', flat: no }">Custom period</a>
      </div>
      <p class="muted" style="margin:0 0 8px">Statement of account · MMC · {{ store.fyLabel() }}</p>
      <app-statement-view [st]="st()" (rowClick)="open($event)" />
    </div>

    @if (form()) {
      <app-sheet (closed)="form.set(false)">
        <h2 style="font-size:17px;margin-bottom:12px">{{ editId() ? 'Edit' : 'Add' }} arrears / advance</h2>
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
  `,
})
export class FlatDetail {
  store = inject(Store);
  no = inject(ActivatedRoute).snapshot.paramMap.get('no')!;
  fmt = money; abs = Math.abs;
  flat = computed(() => this.store.master()!.flats.find(f => f.flatNo === this.no && !f.deleted));
  st = computed(() => buildStatement(this.store.lines(), 'MAINT_RECV', this.store.range().from, this.store.range().to, this.no));

  form = signal(false); editId = signal(''); kind = signal<'due' | 'adv'>('due'); err = signal('');
  date = signal(''); amount = signal<number | null>(null); reference = signal(''); narration = signal('');

  add() {
    this.editId.set(''); this.kind.set('due'); this.date.set(this.store.range().from); this.amount.set(null);
    this.reference.set(''); this.narration.set(''); this.err.set(''); this.form.set(true);
  }
  open(r: StmtRow) {
    if (r.ref !== 'flatdue' || !this.store.canEdit()) return;
    const d = this.store.fy()!.flatDues.find(x => x.id === r.refId);
    if (!d) return;
    this.editId.set(d.id); this.kind.set(d.amount >= 0 ? 'due' : 'adv'); this.date.set(d.date);
    this.amount.set(paiseToRupees(Math.abs(d.amount))); this.reference.set(d.reference); this.narration.set(d.narration);
    this.err.set(''); this.form.set(true);
  }
  save() {
    const amt = rupeesToPaise(this.amount() ?? 0);
    if (!this.date() || amt <= 0) { this.err.set('Enter the date and a positive amount'); return; }
    const old = this.editId() ? this.store.fy()!.flatDues.find(x => x.id === this.editId()) : undefined;
    const rec: FlatDue = {
      id: this.editId() || uuid(), flatNo: this.no, date: this.date(), reference: this.reference().trim(), narration: this.narration().trim(),
      amount: this.kind() === 'due' ? amt : -amt, rev: old?.rev ?? 0, updatedAt: '', updatedBy: '',
    };
    this.store.saveFlatDue(rec);
    this.form.set(false);
  }
  del() { this.store.removeFlatDue(this.editId()); this.form.set(false); }

  print() { window.print(); }
  csv() {
    const f = (p: number) => (p / 100).toFixed(2), s = this.st();
    downloadCsv(`flat-${this.no}-${this.store.fyLabel()}.csv`, [
      ['Date', 'Reference', 'Narration', 'Debit', 'Credit', 'Balance (+Dr / -Cr)'],
      ['', '', 'Opening balance b/f', '', '', f(s.opening)],
      ...s.rows.map(r => [r.date, r.reference, r.narration, f(r.dr), f(r.cr), f(r.run)]),
      ['', '', 'Totals', f(s.totalDr), f(s.totalCr), f(s.closing)],
    ]);
  }
}
