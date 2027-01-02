import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { Store } from '../core/store.service';
import { APP_VERSION } from '../version';
import { installApp, installed } from '../core/install';
import { ownerSession } from '../core/owner-session';

@Component({
  selector: 'app-login',
  imports: [FormsModule, RouterLink],
  template: `
    <div class="login">
      <div class="logo"><svg viewBox="0 0 24 24" width="40" height="40" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2.5 4 5.5v6c0 4.8 3.4 8.6 8 10 4.6-1.4 8-5.2 8-10v-6z"/><path d="M9 7v10M12 7v10M15 7v10M6.8 9.5h10.4M6.8 13.5h10.4" stroke-width="1.3"/></svg></div>
      <h1>Sentry App</h1>
      <p class="muted" style="margin:4px 0 20px">Sign in to open the books.</p>

      @if (saved()) {
        <div class="banner ok">Welcome back, <b>{{ saved() }}</b></div>
        <label class="f">PIN<input type="password" inputmode="numeric" autocomplete="current-password" [ngModel]="pin()" (ngModelChange)="pin.set($event)" (keyup.enter)="go()"></label>
      } @else {
        <label class="f">Username<input autocomplete="username" autocapitalize="off" [ngModel]="user()" (ngModelChange)="user.set($event)"></label>
        <label class="f">Password<input type="password" autocomplete="current-password" [ngModel]="password()" (ngModelChange)="password.set($event)"></label>
        <label class="f">Association code<input autocomplete="organization" autocapitalize="characters" [ngModel]="code()" (ngModelChange)="code.set($event)" (keyup.enter)="go()"></label>
        <label class="f">Create a PIN for this device<input type="password" inputmode="numeric" placeholder="4+ digits, optional" [ngModel]="pin()" (ngModelChange)="pin.set($event)"></label>
      }
      @if (error()) { <div class="banner err">{{ error() }}</div> }
      <button class="btn block" [disabled]="busy()" (click)="go()">@if (busy()) { <span class="spin"></span> } Sign in</button>
      <p style="text-align:center">New here? <a routerLink="/register"><b>Register</b></a></p>
      @if (saved()) {
        <p style="text-align:center"><a (click)="forgot()"><b>Forgot PIN?</b></a></p>
        <p style="text-align:center"><a class="muted" (click)="other()">Use a different account</a></p>
      }
      @if (!installed()) {
        <button type="button" class="btn ghost block" style="margin-top:12px" (click)="install()">Install app</button>
        @if (installHelp()) { <div class="banner ok" role="status" style="margin-top:10px">{{ installHelp() }}</div> }
      }
      <p style="text-align:center;margin-top:20px"><a class="muted" routerLink="/admin">Platform administrator</a></p>
      <p class="muted" style="text-align:center;font-size:12px;margin-top:24px">Version {{ version }}</p>
    </div>
  `,
})
export class Login {
  private store = inject(Store);
  private router = inject(Router);
  saved = signal(''); user = signal(''); password = signal(''); code = signal(localStorage.getItem('code') ?? ''); pin = signal(''); error = signal(''); busy = signal(false);
  version = APP_VERSION;
  installed = installed; installHelp = signal('');
  async install() { this.installHelp.set(await installApp()); }

  constructor() {
    if (ownerSession.get()) this.router.navigateByUrl('/my');
    this.store.sealedUser().then(u => this.saved.set(u ?? ''));
  }
  other() { this.saved.set(''); this.pin.set(''); }
  /** Drops the saved PIN; the password signs in again and a new PIN can be chosen. */
  async forgot() {
    await this.store.forgetPin();
    const [code, user] = this.saved().split('/');
    this.code.set(code); this.user.set(user ?? ''); this.error.set('');
    this.other();
  }

  async go() {
    this.error.set(''); this.busy.set(true);
    try {
      if (this.saved()) await this.store.loginWithPin(this.pin());
      else {
        if (!this.user().trim() || !this.password() || !this.code().trim()) throw new Error('Enter the association code, username and password');
        if (this.pin() && this.pin().length < 4) throw new Error('PIN must be at least 4 characters');
        const who = await this.store.loginWithPassword(this.code(), this.user(), this.password(), this.pin());
        localStorage.setItem('code', this.code().trim().toUpperCase());
        if (who === 'owner') { await this.router.navigateByUrl('/my'); return; }
      }
      this.router.navigateByUrl(this.store.needsInit() ? '/setup' : '/home');
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : 'Sign in failed');
    } finally { this.busy.set(false); }
  }
}
