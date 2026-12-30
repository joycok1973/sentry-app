import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ApiService, Tenant } from '../core/api.service';

/** Platform administrator: add associations and switch them on or off. It cannot see their books. */
@Component({
  selector: 'app-admin',
  imports: [FormsModule, RouterLink],
  template: `
    <div class="login">
      <h1>Associations</h1>
      @if (error()) { <div class="banner err">{{ error() }}</div> }
      @if (msg()) { <div class="banner ok">{{ msg() }}</div> }
      @if (!token()) {
        <p class="muted">Platform administrator sign-in.</p>
        <label class="f">Username<input autocomplete="username" autocapitalize="off" [ngModel]="user()" (ngModelChange)="user.set($event)"></label>
        <label class="f">Password<input type="password" autocomplete="current-password" [ngModel]="password()" (ngModelChange)="password.set($event)" (keyup.enter)="signIn()"></label>
        <button class="btn block" [disabled]="busy()" (click)="signIn()">Sign in</button>
      } @else {
        <div class="list">
          @for (t of tenants(); track t.code) {
            <div class="item">
              <div class="main"><div class="t">{{ t.code }} @if (!t.active) { <span class="chip">Off</span> }</div><div class="s">{{ t.name }}</div></div>
              <button class="btn ghost" [disabled]="busy()" (click)="toggle(t)">{{ t.active ? 'Switch off' : 'Switch on' }}</button>
            </div>
          } @empty { <div class="empty">No associations yet.</div> }
        </div>
        <div class="card">
          <h3>Add an association</h3>
          <label class="f">Code (used at sign-in)<input autocapitalize="characters" placeholder="e.g. GREENPARK" [ngModel]="code()" (ngModelChange)="code.set($event)"></label>
          <label class="f">Name<input [ngModel]="name()" (ngModelChange)="name.set($event)"></label>
          <label class="f">First administrator's username<input autocomplete="off" autocapitalize="off" [ngModel]="admin()" (ngModelChange)="admin.set($event)"></label>
          <label class="f">Their password<input type="password" autocomplete="new-password" [ngModel]="adminPassword()" (ngModelChange)="adminPassword.set($event)"></label>
          <label class="f">Financial year starts in (cannot be changed later)
            <select [ngModel]="startMonth()" (ngModelChange)="startMonth.set($event)">
              @for (m of months; track m; let i = $index) { <option [ngValue]="i + 1">{{ m }}</option> }
            </select>
          </label>
          <button class="btn block" [disabled]="busy()" (click)="create()">@if (busy()) { <span class="spin"></span> } Create</button>
        </div>
        <p style="text-align:center"><a class="muted" (click)="token.set('')">Sign out</a></p>
      }
      <p style="text-align:center"><a class="muted" routerLink="/login">Back to sign in</a></p>
    </div>
  `,
})
export class Admin {
  private api = inject(ApiService);
  token = signal(''); user = signal(''); password = signal('');   // the token lives only while this screen is open
  tenants = signal<Tenant[]>([]); code = signal(''); name = signal(''); admin = signal(''); adminPassword = signal('');
  busy = signal(false); error = signal(''); msg = signal('');
  months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  startMonth = signal(4);

  private async run(work: () => Promise<void>) {
    this.error.set(''); this.msg.set(''); this.busy.set(true);
    try { await work(); }
    catch (e) { this.error.set(e instanceof Error ? e.message : 'Failed'); }
    finally { this.busy.set(false); }
  }
  private async load() { this.tenants.set(await this.api.tenants(this.token())); }

  signIn() {
    return this.run(async () => {
      this.token.set((await this.api.adminLogin(this.user().trim(), this.password())).token);
      this.password.set('');
      await this.load();
    });
  }
  create() {
    return this.run(async () => {
      const code = this.code().trim().toUpperCase();
      await this.api.createTenant(this.token(), { code, name: this.name(), admin: this.admin(), password: this.adminPassword(), startMonth: this.startMonth() });
      this.code.set(''); this.name.set(''); this.admin.set(''); this.adminPassword.set('');
      await this.load();
      this.msg.set(`${code} created.`);
    });
  }
  toggle(t: Tenant) {
    if (t.active && !confirm(`Switch off ${t.code}? Its users will not be able to sign in.`)) return;
    return this.run(async () => { await this.api.setTenantActive(this.token(), t.code, !t.active); await this.load(); });
  }
}
