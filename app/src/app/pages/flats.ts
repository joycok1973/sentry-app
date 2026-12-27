import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AppBar, Sheet } from '../ui';
import { Store } from '../core/store.service';
import { flatOutstanding } from '../core/ledger-engine';
import { Flat } from '../core/models';
import { money, paiseToRupees, rupeesToPaise, todayIso } from '../core/utils';

@Component({
  selector: 'app-flats',
  imports: [AppBar, Sheet, FormsModule, RouterLink],
  template: `
    <app-bar title="Flats" [back]="true">
      @if (store.canEdit()) { <button class="icon-btn" (click)="edit(null)" aria-label="Add flat">＋</button> }
    </app-bar>
    <div class="page">
      <div class="grid2" style="margin-bottom:12px">
        <div class="stat"><div class="k">Total outstanding</div><div class="v out">{{ fmt(total()) }}</div></div>
        <div class="stat"><div class="k">Flats with dues</div><div class="v">{{ owing() }} / {{ rows().length }}</div></div>
      </div>
      @if (store.canEdit() && rows().length) {
        <button class="btn ghost block" style="margin-bottom:12px" (click)="genDemand()">Generate maintenance demand up to this month</button>
      }
      @if (msg()) { <div class="banner ok">{{ msg() }}</div> }
      @if (!rows().length) { <div class="empty">No flats yet. Tap ＋ to add one.</div> }
      <div class="list only-m">
        @for (r of rows(); track r.flat.id) {
          <a class="item" [routerLink]="['/flats', r.flat.flatNo]">
            <div class="main"><div class="t">Flat {{ r.flat.flatNo }} @if (r.flat.ownerName) { <span class="muted">· {{ r.flat.ownerName }}</span> }</div>
              <div class="s">Demand {{ fmt(r.demanded + r.opening) }} · Paid {{ fmt(r.received) }}</div></div>
            @if (store.canEdit()) { <button class="icon-btn" aria-label="Edit flat" (click)="$event.preventDefault(); $event.stopPropagation(); edit(r.flat)">✎</button> }
            <div class="amt" [class.out]="r.outstanding>0" [class.in]="r.outstanding<0">{{ r.outstanding<0 ? 'Adv ' + fmt(-r.outstanding) : fmt(r.outstanding) }}</div>
          </a>
        }
      </div>
    </div>

    @if (rows().length) {
      <div class="only-d page" style="padding-top:0;overflow-x:auto">
        <table class="tbl">
          <thead><tr><th>Flat</th><th>Owner</th><th>Tenant</th><th class="num">Monthly</th><th class="num">Demand</th><th class="num">Paid</th><th class="num">Outstanding</th><th></th></tr></thead>
          <tbody>
            @for (r of rows(); track r.flat.id) {
              <tr class="click" [routerLink]="['/flats', r.flat.flatNo]">
                <td><b>{{ r.flat.flatNo }}</b></td><td>{{ r.flat.ownerName }}</td><td class="dim">{{ r.flat.tenantName }}</td>
                <td class="num">{{ fmt(r.flat.monthlyMaintenance) }}</td>
                <td class="num">{{ fmt(r.demanded + r.opening) }}</td><td class="num">{{ fmt(r.received) }}</td>
                <td class="num" [class.out]="r.outstanding>0" [class.in]="r.outstanding<0"><b>{{ r.outstanding<0 ? 'Adv ' + fmt(-r.outstanding) : fmt(r.outstanding) }}</b></td>
                <td>@if (store.canEdit()) { <button class="icon-btn" aria-label="Edit flat" (click)="$event.stopPropagation(); edit(r.flat)">✎</button> }</td>
              </tr>
            }
          </tbody>
          <tfoot><tr style="background:var(--bg)"><td colspan="6"><b>Total outstanding</b></td><td class="num"><b>{{ fmt(total()) }}</b></td><td></td></tr></tfoot>
        </table>
      </div>
    }

    @if (form(); as f) {
      <app-sheet (closed)="form.set(null)">
        <h2 style="font-size:17px;margin-bottom:12px">{{ f.id ? 'Edit' : 'Add' }} flat</h2>
        <label class="f">Flat no.<input [ngModel]="no()" (ngModelChange)="no.set($event)" [disabled]="!!f.id" placeholder="e.g. 5A"></label>
        <label class="f">Owner name<input [ngModel]="owner()" (ngModelChange)="owner.set($event)"></label>
        <label class="f">Tenant name (optional)<input [ngModel]="tenant()" (ngModelChange)="tenant.set($event)"></label>
        <label class="f">Monthly maintenance (₹)<input type="number" inputmode="decimal" [ngModel]="monthly()" (ngModelChange)="monthly.set($event)"></label>
        <p class="muted" style="margin-top:0">Arrears and advances brought forward are entered date-wise on the flat's statement.</p>
        @if (err()) { <div class="banner err">{{ err() }}</div> }
        <button class="btn block" (click)="save()">Save</button>
      </app-sheet>
    }
  `,
})
export class Flats {
  store = inject(Store);
  fmt = money;
  msg = signal(''); err = signal(''); form = signal<Flat | { id: '' } | null>(null);
  no = signal(''); owner = signal(''); tenant = signal(''); monthly = signal<number>(3750);

  rows = computed(() => flatOutstanding(this.store.master()!, this.store.lines(), this.store.range().to));
  total = computed(() => this.rows().filter(r => r.outstanding > 0).reduce((s, r) => s + r.outstanding, 0));
  owing = computed(() => this.rows().filter(r => r.outstanding > 0).length);

  edit(f: Flat | null) {
    this.err.set('');
    this.form.set(f ?? { id: '' });
    this.no.set(f?.flatNo ?? ''); this.owner.set(f?.ownerName ?? ''); this.tenant.set(f?.tenantName ?? '');
    this.monthly.set(paiseToRupees(f?.monthlyMaintenance ?? rupeesToPaise(this.store.cfg().defaultMaintenance)));
  }
  save() {
    const no = this.no().trim().toUpperCase();
    if (!no) { this.err.set('Flat number is required'); return; }
    const existing = this.store.master()!.flats.find(x => !x.deleted && x.flatNo.toUpperCase() === no);
    const cur = this.form() as Flat;
    if (existing && existing.id !== cur.id) { this.err.set('This flat already exists'); return; }
    const rec: Flat = {
      id: cur.id || 'flat-' + no, flatNo: no, ownerName: this.owner().trim(), tenantName: this.tenant().trim() || undefined,
      monthlyMaintenance: rupeesToPaise(this.monthly() ?? 0), active: true, rev: existing?.rev ?? 0, updatedAt: '', updatedBy: '',
    };
    this.store.saveFlat(rec);
    this.form.set(null);
  }
  genDemand() {
    const t = todayIso(), r = this.store.range();
    const upto = (t < r.from ? r.from : t > r.to ? r.to : t).slice(0, 7);
    const n = this.store.generateDemands(upto);
    this.msg.set(n ? `${n} demand entries created.` : 'Demand already generated up to this month.');
  }
}
