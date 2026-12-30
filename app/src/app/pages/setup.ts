import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { Store } from '../core/store.service';

@Component({
  selector: 'app-setup',
  imports: [FormsModule],
  template: `
    <div class="login">
      <div class="logo">✦</div>
      <h1>Set up the books</h1>
      @if (!store.canEdit()) {
        <div class="banner err">The books have not been set up yet and your account has read-only access. Ask the treasurer to sign in first.</div>
      } @else {
        <p class="muted">The database is empty. We will create a starter chart of accounts (ledgers) that you can edit later.</p>
        <label class="f">Bank name<input [ngModel]="bank()" (ngModelChange)="bank.set($event)"></label>
        <label class="f">Account number<input inputmode="numeric" [ngModel]="acc()" (ngModelChange)="acc.set($event)"></label>
        <label class="f">IFSC<input [ngModel]="ifsc()" (ngModelChange)="ifsc.set($event)"></label>
        <button class="btn block" (click)="go()">Create books</button>
      }
    </div>
  `,
})
export class Setup {
  store = inject(Store);
  private router = inject(Router);
  bank = signal(''); acc = signal(''); ifsc = signal('');
  constructor() { if (!this.store.needsInit()) this.leave(); }   // coming back here must not create the books again
  private leave() { this.router.navigateByUrl('/home', { replaceUrl: true }); }
  async go() {
    if (!this.store.needsInit()) { this.leave(); return; }
    await this.store.initBooks(this.bank(), this.acc(), this.ifsc());
    this.router.navigateByUrl('/opening', { replaceUrl: true });
  }
}
