import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AppBar, Sheet } from '../ui';
import { Store } from '../core/store.service';
import { flatOutstanding } from '../core/ledger-engine';
import { Flat } from '../core/models';
import { money, paiseToRupees, rupeesToPaise, todayIso, downloadCsv } from '../core/utils';
import { ShareButtons } from '../core/share-buttons';

@Component({
  selector: 'app-flats',
  imports: [AppBar, Sheet, FormsModule, ShareButtons],
  template: `
    <app-bar title="Flats" [back]="true">
      <button type="button" class="round-btn" (click)="csv()" aria-label="Download CSV" title="Download CSV"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 11l5 5 5-5M5 20h14"/></svg></button>
      <app-share [csv]="shareRows" [heading]="'Flats'" />
      @if (store.canEdit()) { <button class="round-btn" (click)="edit(null)" aria-label="Add flat"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></button> }
    </app-bar>
    <div class="page">
      @if (store.canEdit() && rows().length) {
        <button class="btn ghost block" style="margin-bottom:12px" (click)="genDemand()">Generate maintenance demand up to this month</button>
      }
      @if (msg()) { <div class="banner ok">{{ msg() }}</div> }
      @if (!rows().length) { <div class="empty">No flats yet. Tap ＋ to add one.</div> }
      <div class="list only-m">
        @for (r of rows(); track r.flat.id) {
          <div class="item" (click)="store.canEdit() && edit(r.flat)">
            <div class="main"><div class="t">Flat {{ r.flat.flatNo }} @if (r.flat.ownerName) { <span class="muted">· {{ r.flat.ownerName }}</span> }</div>
              <div class="s">@if (r.flat.ownerMobile) { {{ r.flat.ownerMobile }} · }@if (r.flat.tenantName) { Tenant {{ r.flat.tenantName }}@if (r.flat.tenantMobile) { {{ r.flat.tenantMobile }} } · }Monthly {{ fmt(r.flat.monthlyMaintenance) }}</div></div>
            @if (store.canEdit()) { <button class="icon-btn" aria-label="Edit flat" (click)="$event.stopPropagation(); edit(r.flat)">✎</button> }
          </div>
        }
      </div>
    </div>

    @if (rows().length) {
      <div class="only-d page" style="padding-top:0;overflow-x:auto">
        <table class="tbl">
          <thead><tr><th>Flat</th><th>Owner</th><th>Owner mobile</th><th>Owner contact</th><th>Tenant</th><th>Tenant mobile</th><th>Tenant contact</th><th class="num">Monthly</th><th></th></tr></thead>
          <tbody>
            @for (r of rows(); track r.flat.id) {
              <tr class="click" (click)="store.canEdit() && edit(r.flat)">
                <td><b>{{ r.flat.flatNo }}</b></td><td>{{ r.flat.ownerName }}</td><td>{{ r.flat.ownerMobile }}</td><td>{{ r.flat.ownerContact }}</td>
                <td>{{ r.flat.tenantName }}</td><td>{{ r.flat.tenantMobile }}</td><td>{{ r.flat.tenantContact }}</td>
                <td class="num">{{ fmt(r.flat.monthlyMaintenance) }}</td>
                <td>@if (store.canEdit()) { <button class="icon-btn" aria-label="Edit flat" (click)="$event.stopPropagation(); edit(r.flat)">✎</button> }</td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    }

    @if (form(); as f) {
      <app-sheet (closed)="form.set(null)">
        <h2 style="font-size:17px;margin-bottom:12px">{{ f.id ? 'Edit' : 'Add' }} flat</h2>
        <label class="f">Flat no.<input [ngModel]="no()" (ngModelChange)="no.set($event)" [disabled]="!!f.id" placeholder="e.g. 5A"></label>
        <label class="f">Owner name<input [ngModel]="owner()" (ngModelChange)="owner.set($event)"></label>
        <div class="row-btns">
          <label class="f" style="flex:1">Owner mobile no.<input type="tel" inputmode="tel" [ngModel]="ownerMobile()" (ngModelChange)="ownerMobile.set($event)"></label>
          <label class="f" style="flex:1">Owner contact no.<input type="tel" inputmode="tel" [ngModel]="ownerContact()" (ngModelChange)="ownerContact.set($event)"></label>
        </div>
        <label class="f">Tenant name (optional)<input [ngModel]="tenant()" (ngModelChange)="tenant.set($event)"></label>
        <div class="row-btns">
          <label class="f" style="flex:1">Tenant mobile no.<input type="tel" inputmode="tel" [ngModel]="tenantMobile()" (ngModelChange)="tenantMobile.set($event)"></label>
          <label class="f" style="flex:1">Tenant contact no.<input type="tel" inputmode="tel" [ngModel]="tenantContact()" (ngModelChange)="tenantContact.set($event)"></label>
        </div>
        <label class="f">Monthly maintenance (₹)<input type="number" inputmode="decimal" [ngModel]="monthly()" (ngModelChange)="monthly.set($event)"></label>
        <p class="muted" style="margin-top:0">Pending MMC and advances are entered under More → Pending MMC (Opening).</p>
        @if (err()) { <div class="banner err">{{ err() }}</div> }
        <button class="btn block" (click)="save()">Save</button>
      </app-sheet>
    }
  `,
})
export class Flats {
  shareRows = () => this.csv();
  store = inject(Store);
  fmt = money;
  msg = signal(''); err = signal(''); form = signal<Flat | { id: '' } | null>(null);
  no = signal(''); owner = signal(''); tenant = signal(''); ownerMobile = signal(''); ownerContact = signal(''); tenantMobile = signal(''); tenantContact = signal(''); monthly = signal<number>(3750);

  rows = computed(() => flatOutstanding(this.store.master()!, this.store.lines(), this.store.range().to));
  total = computed(() => this.rows().filter(r => r.outstanding > 0).reduce((s, r) => s + r.outstanding, 0));
  owing = computed(() => this.rows().filter(r => r.outstanding > 0).length);

  edit(f: Flat | null) {
    this.err.set('');
    this.form.set(f ?? { id: '' });
    this.no.set(f?.flatNo ?? ''); this.owner.set(f?.ownerName ?? ''); this.tenant.set(f?.tenantName ?? '');
    this.ownerMobile.set(f?.ownerMobile ?? ''); this.ownerContact.set(f?.ownerContact ?? '');
    this.tenantMobile.set(f?.tenantMobile ?? ''); this.tenantContact.set(f?.tenantContact ?? '');
    this.monthly.set(paiseToRupees(f?.monthlyMaintenance ?? rupeesToPaise(this.store.defaultMaintenance())));
  }
  save() {
    const no = this.no().trim().toUpperCase();
    if (!no) { this.err.set('Flat number is required'); return; }
    const existing = this.store.master()!.flats.find(x => !x.deleted && x.flatNo.toUpperCase() === no);
    const cur = this.form() as Flat;
    if (existing && existing.id !== cur.id) { this.err.set('This flat already exists'); return; }
    const rec: Flat = {
      id: cur.id || 'flat-' + no, flatNo: no, ownerName: this.owner().trim(), tenantName: this.tenant().trim() || undefined,
      ownerMobile: this.ownerMobile().trim() || undefined, ownerContact: this.ownerContact().trim() || undefined,
      tenantMobile: this.tenantMobile().trim() || undefined, tenantContact: this.tenantContact().trim() || undefined,
      monthlyMaintenance: rupeesToPaise(this.monthly() ?? 0), active: true, rev: existing?.rev ?? 0, updatedAt: '', updatedBy: '',
    };
    this.store.saveFlat(rec);
    this.form.set(null);
  }
  async genDemand() {
    this.msg.set('');
    const t = todayIso(), r = this.store.range();
    const upto = (t < r.from ? r.from : t > r.to ? r.to : t).slice(0, 7);
    const n = this.store.generateDemands(upto);
    if (!n) this.msg.set('Demand already generated up to this month.');
    else if (await this.store.settled()) this.msg.set(`${n} demand entries created.`);
  }
  private rs = (p: number) => (p / 100).toFixed(2);
  csv() {
    downloadCsv('flats.csv', [
      ['Flat', 'Owner', 'Owner mobile', 'Owner contact', 'Tenant', 'Tenant mobile', 'Tenant contact', 'Monthly maintenance', 'Outstanding'],
      ...this.rows().map(r => [r.flat.flatNo, r.flat.ownerName ?? '', r.flat.ownerMobile ?? '', r.flat.ownerContact ?? '', r.flat.tenantName ?? '',
        r.flat.tenantMobile ?? '', r.flat.tenantContact ?? '', this.rs(r.flat.monthlyMaintenance), this.rs(r.outstanding)])]);
  }
}
