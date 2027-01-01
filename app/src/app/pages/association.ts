import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AppBar } from '../ui';
import { Store } from '../core/store.service';

/** The association's names and usual maintenance. Saved with its books, so a new deployment does not overwrite them. */
@Component({
  selector: 'app-association',
  imports: [AppBar, FormsModule],
  template: `
    <app-bar title="Association" [back]="true" />
    <div class="page">
      <label class="f">Full name<input [ngModel]="title()" (ngModelChange)="title.set($event); saved.set(false)" [disabled]="!store.canEdit()"></label>
      <label class="f">Short name (shown on the Home page)<input maxlength="20" [ngModel]="short()" (ngModelChange)="short.set($event); saved.set(false)" [disabled]="!store.canEdit()"></label>
      <label class="f">Usual monthly maintenance ₹ (offered for a new flat)<input type="number" inputmode="decimal" min="0" [ngModel]="maintenance()" (ngModelChange)="maintenance.set($event); saved.set(false)" [disabled]="!admin()"></label>
      @if (saved()) { <div class="banner ok">Saved.</div> }
      @if (store.canEdit()) { <button class="btn block" [disabled]="!title().trim() || !short().trim() || !(maintenance()! >= 0)" (click)="save()">Save</button> }
    </div>
  `,
})
export class Association {
  store = inject(Store);
  title = signal(this.store.cfg().appTitle); short = signal(this.store.cfg().tenantName); saved = signal(false);
  maintenance = signal<number | null>(this.store.defaultMaintenance());
  admin = () => this.store.perm() === 'admin' && this.store.canEdit();

  async save() {
    this.saved.set(false);
    const appTitle = this.title().trim(), tenantName = this.short().trim();
    const defaultMaintenance = this.maintenance()!;
    this.store.editMaster('Association settings', m => { m.settings = { ...m.settings, appTitle, tenantName, ...(this.admin() ? { defaultMaintenance } : {}) }; });
    if (await this.store.settled()) this.saved.set(true);
  }
}
