import { Component, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AppBar } from '../ui';
import { Store } from '../core/store.service';
import { APP_BUILT, APP_VERSION } from '../version';

@Component({
  selector: 'app-more',
  imports: [AppBar, RouterLink],
  template: `
    <app-bar title="More" />
    <div class="page">
      <div class="card">
        <b>{{ store.user() }}</b> <span class="chip">{{ store.perm()==='read' ? 'Viewer' : 'Editor' }}</span>
        <div class="muted">{{ store.cfg().appTitle }}</div>
      </div>

      <div class="list">
        <a class="item" routerLink="/flats"><div class="main"><div class="t">Flats</div><div class="s">Owners and monthly maintenance</div></div>›</a>
        <a class="item" routerLink="/association"><div class="main"><div class="t">Association</div><div class="s">Full and short name</div></div>›</a>
        <a class="item" routerLink="/history"><div class="main"><div class="t">History</div><div class="s">Who changed what, and when</div></div>›</a>
        <a class="item" routerLink="/old-dues"><div class="main"><div class="t">Pending MMC (Opening)</div><div class="s">Flat arrears from before this app</div></div>›</a>
        <a class="item" routerLink="/invoices"><div class="main"><div class="t">Pending invoices</div><div class="s">Bills to pay, with scans / PDFs</div></div>›</a>
        <a class="item" routerLink="/ledgers"><div class="main"><div class="t">Account heads (ledgers)</div><div class="s">Chart of accounts</div></div>›</a>
        <a class="item" routerLink="/opening"><div class="main"><div class="t">Opening balances</div><div class="s">Bank, cash, FDs, funds</div></div>›</a>
        <a class="item" routerLink="/fds"><div class="main"><div class="t">Fixed deposits</div><div class="s">FD register</div></div>›</a>
      </div>

      <div class="card">
        <h3>Financial year</h3>
        <select class="in" [value]="store.fyLabel()" (change)="switchYear($any($event.target).value)">
          @for (y of years(); track y) { <option [value]="y" [selected]="y===store.fyLabel()">{{ y }}</option> }
        </select>
        @if (store.canEdit()) {
          <button class="btn ghost block" style="margin-top:10px" (click)="carry()">Carry forward balances from previous year</button>
        }
        @if (msg()) { <div class="banner ok" style="margin-top:10px">{{ msg() }}</div> }
      </div>

      <div class="card">
        <h3>Sync</h3>
        <p style="margin:0 0 10px">Status: <b>{{ store.sync() }}</b> @if (store.syncMsg()) { <span class="muted">· {{ store.syncMsg() }}</span> }</p>
        <button class="btn block" (click)="store.syncNow()">Sync now</button>
      </div>

      <div class="row-btns">
        <button class="btn ghost" style="flex:1" (click)="logout(false)">Sign out</button>
        <button class="btn ghost" style="flex:1" (click)="logout(true)">Forget this device</button>
      </div>
      <p class="muted" style="text-align:center;margin-top:16px">{{ store.cfg().repo }} · {{ store.cfg().branch }}<br>Version {{ version }}@if (built) { · {{ built }} }</p>
    </div>
  `,
})
export class More {
  store = inject(Store);
  private router = inject(Router);
  version = APP_VERSION; built = APP_BUILT;
  years = signal<string[]>([]); msg = signal('');
  constructor() { this.store.listYears().then(y => this.years.set(y)); }

  async switchYear(y: string) { if (y !== this.store.fyLabel()) await this.store.loadYear(y); }
  async carry() {
    try { const n = await this.store.carryForward(); this.msg.set(`Carried forward ${n} balances.`); }
    catch (e) { this.msg.set(e instanceof Error ? e.message : 'Failed'); }
  }
  async logout(forget: boolean) {
    await this.store.logout();
    if (forget) await this.store.forgetDevice();
    this.router.navigateByUrl('/login');
  }
}
