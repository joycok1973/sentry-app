import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { ConfigService } from '../core/config.service';
import { Store } from '../core/store.service';
import { APP_VERSION } from '../version';
import { fyLabelOf, todayIso } from '../core/utils';

@Component({
  selector: 'app-login',
  imports: [FormsModule],
  template: `
    <div class="login">
      <div class="logo">₹</div>
      <h1>{{ cfg.cfg.appTitle }}</h1>
      <p class="muted" style="margin:4px 0 20px">Sign in with your GitHub account to open the books.</p>

      @if (!cfg.cfg.repo || cfg.cfg.repo.startsWith('your-org')) {
        <div class="banner">Set <b>repo</b> in <code>app-config.txt</code> (owner/name of the data repository) before signing in.</div>
      }
      @if (saved()) {
        <div class="banner ok">Welcome back, <b>{{ saved() }}</b></div>
        <label class="f">PIN<input type="password" inputmode="numeric" autocomplete="current-password" [ngModel]="pin()" (ngModelChange)="pin.set($event)" (keyup.enter)="go()"></label>
      } @else {
        <label class="f">GitHub username<input autocomplete="username" autocapitalize="off" [ngModel]="user()" (ngModelChange)="user.set($event)"></label>
        <label class="f">Personal access token<input type="password" autocomplete="off" placeholder="github_pat_…" [ngModel]="token()" (ngModelChange)="token.set($event)"></label>
        <label class="f">Create a PIN for this device<input type="password" inputmode="numeric" placeholder="4+ digits, optional" [ngModel]="pin()" (ngModelChange)="pin.set($event)"></label>
      }
      <label class="f">Financial year
        <select [ngModel]="fy()" (ngModelChange)="fy.set($event)">
          @for (y of years; track y) { <option [value]="y">{{ y }}</option> }
        </select>
      </label>
      @if (error()) { <div class="banner err">{{ error() }}</div> }
      <button class="btn block" [disabled]="busy()" (click)="go()">@if (busy()) { <span class="spin"></span> } Sign in</button>
      @if (saved()) { <p style="text-align:center"><a class="muted" (click)="other()">Use a different account</a></p> }
      <p class="muted" style="text-align:center;font-size:12px;margin-top:24px">Version {{ version }}</p>
    </div>
  `,
})
export class Login {
  cfg = inject(ConfigService);
  private store = inject(Store);
  private router = inject(Router);
  saved = signal(''); user = signal(''); token = signal(''); pin = signal(''); error = signal(''); busy = signal(false);
  version = APP_VERSION;
  years: string[] = []; fy = signal('');

  constructor() {
    const cur = fyLabelOf(todayIso(), this.cfg.cfg.fyStartMonth);
    const sy = +cur.slice(0, 4), lab = (y: number) => `${y}-${String((y + 1) % 100).padStart(2, '0')}`;
    this.years = [lab(sy + 1), cur, lab(sy - 1), lab(sy - 2)];
    this.fy.set(cur);
    this.store.sealedUser().then(u => this.saved.set(u ?? ''));
  }
  other() { this.saved.set(''); this.pin.set(''); }

  async go() {
    this.error.set(''); this.busy.set(true);
    try {
      if (this.saved()) await this.store.loginWithPin(this.pin(), this.fy());
      else {
        if (!this.user().trim() || !this.token().trim()) throw new Error('Enter your GitHub username and token');
        if (this.pin() && this.pin().length < 4) throw new Error('PIN must be at least 4 characters');
        await this.store.loginWithToken(this.user(), this.token(), this.pin(), this.fy());
      }
      this.router.navigateByUrl(this.store.needsInit() ? '/setup' : '/home');
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : 'Sign in failed');
    } finally { this.busy.set(false); }
  }
}
