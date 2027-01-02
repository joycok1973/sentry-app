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
        <a class="item" routerLink="/association"><div class="main"><div class="t">Association</div><div class="s">Names and usual maintenance</div></div>›</a>
        <a class="item" routerLink="/history"><div class="main"><div class="t">History</div><div class="s">Who changed what, and when</div></div>›</a>
        <a class="item" routerLink="/invoices"><div class="main"><div class="t">Receivables & Payables</div><div class="s">Bills we raise and bills we receive</div></div>›</a>
        <a class="item" routerLink="/vendors"><div class="main"><div class="t">Parties</div><div class="s">Suppliers, customers and flats</div></div>›</a>
        <a class="item" routerLink="/vendor-statements"><div class="main"><div class="t">Party statements</div><div class="s">Bills, payments and balances</div></div>›</a>
        <a class="item" routerLink="/ledgers"><div class="main"><div class="t">Account heads (ledgers)</div><div class="s">Chart of accounts</div></div>›</a>
        <a class="item" routerLink="/opening"><div class="main"><div class="t">Opening balance</div><div class="s">Bank, cash, funds, dues of parties and flats</div></div>›</a>
        <a class="item" routerLink="/fds"><div class="main"><div class="t">Deposits</div><div class="s">Fixed and recurring deposits</div></div>›</a>
        @if (store.perm()==='admin') {
          <a class="item" routerLink="/users"><div class="main"><div class="t">Users</div><div class="s">Who can sign in, and what they can do</div></div>›</a>
          <a class="item" routerLink="/access"><div class="main"><div class="t">Access log</div><div class="s">Sign-ins, screens opened and filters used</div></div>›</a>
          <a class="item" routerLink="/backup"><div class="main"><div class="t">Backup and restore</div><div class="s">Download the books, or put them back</div></div>›</a>
          <a class="item" routerLink="/years"><div class="main"><div class="t">Financial years</div><div class="s">Add, close or reopen a year</div></div>›</a>
        }
      </div>

      @if (store.canEdit()) {
      <div class="card">
        <h3>Financial year {{ store.fyLabel() }}</h3>
        <button class="btn ghost block" (click)="carry()">Carry forward balances from previous year</button>
        @if (msg()) { <div class="banner ok" style="margin-top:10px">{{ msg() }}</div> }
      </div>
      }

      <div class="row-btns">
        <button class="btn ghost" style="flex:1" (click)="logout(false)">Sign out</button>
        <button class="btn ghost" style="flex:1" (click)="logout(true)">Forget this device</button>
      </div>
      <p class="muted" style="text-align:center;margin-top:16px">Version {{ version }}@if (built) { · {{ built }} }</p>
    </div>
  `,
})
export class More {
  store = inject(Store);
  private router = inject(Router);
  version = APP_VERSION; built = APP_BUILT;
  msg = signal('');

  async carry() {
    const have = this.store.fy()!.openingBalances.filter(o => !o.deleted).length;
    const dated = this.store.datedDues().length;
    if (!confirm(`Carry forward into ${this.store.fyLabel()}?` + (have ? ` Its ${have} opening balance(s), including any typed by hand, will be replaced.` : '')
      + (dated ? ` Its ${dated} dated flat due record(s) will be removed, as the balances carried forward include them.` : ''))) return;
    this.msg.set('');
    try { const n = await this.store.carryForward(); if (await this.store.settled()) this.msg.set(`Carried forward ${n} balances.`); }
    catch (e) { this.msg.set(e instanceof Error ? e.message : 'Failed'); }
  }
  async logout(forget: boolean) {
    await this.store.logout(forget);
    this.router.navigateByUrl('/login');
  }
}
