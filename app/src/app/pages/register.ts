import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ApiService } from '../core/api.service';

/** Anyone asks for a login. An admin of the association has to approve it, and chooses what it may do. */
@Component({
  selector: 'app-register',
  imports: [FormsModule, RouterLink],
  template: `
    <div class="login">
      <h1>Register</h1>
      <p class="muted" style="margin:4px 0 20px">The association approves each registration.</p>
      @if (done()) {
        <div class="banner ok">Registration received. Please contact the association to get it approved. You can sign in once it is.</div>
        <a class="btn block" routerLink="/login">Back to sign in</a>
      } @else {
        <label class="f">Your name<input autocomplete="name" [ngModel]="name()" (ngModelChange)="name.set($event)"></label>
        <label class="f">Flat number (if you have a flat)<input autocapitalize="characters" placeholder="for example 10A" [ngModel]="flat()" (ngModelChange)="flat.set($event)"></label>
        <label class="f">Mobile number<input type="tel" autocomplete="tel" [ngModel]="mobile()" (ngModelChange)="mobile.set($event)"></label>
        <label class="f">Login ID (include your flat number, if you have one)<input autocomplete="username" autocapitalize="off" [placeholder]="flat().trim() ? flat().trim() + '-yourname' : '10A-yourname'" [ngModel]="user()" (ngModelChange)="user.set($event)"></label>
        <label class="f">Password<input type="password" autocomplete="new-password" [ngModel]="password()" (ngModelChange)="password.set($event)"></label>
        <label class="f">Association code<input autocapitalize="characters" [ngModel]="code()" (ngModelChange)="code.set($event)" (keyup.enter)="go()"></label>
        @if (error()) { <div class="banner err">{{ error() }}</div> }
        <button class="btn block" [disabled]="busy()" (click)="go()">@if (busy()) { <span class="spin"></span> } Register</button>
        <p style="text-align:center"><a class="muted" routerLink="/login">Back to sign in</a></p>
      }
    </div>
  `,
})
export class Register {
  private api = inject(ApiService);
  name = signal(''); flat = signal(''); mobile = signal(''); user = signal(''); password = signal('');
  code = signal(localStorage.getItem('code') ?? ''); error = signal(''); busy = signal(false); done = signal(false);

  async go() {
    this.error.set('');
    if (![this.name(), this.mobile(), this.user(), this.password(), this.code()].every(v => v.trim())) {
      this.error.set('Fill in every box; only the flat number may be left empty'); return;
    }
    this.busy.set(true);
    try {
      await this.api.register({ name: this.name(), flat: this.flat(), mobile: this.mobile(), user: this.user(), password: this.password(), code: this.code() });
      this.done.set(true);
    } catch (e) { this.error.set(e instanceof Error ? e.message : 'Could not register'); }
    finally { this.busy.set(false); }
  }
}
