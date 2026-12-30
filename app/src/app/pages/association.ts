import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AppBar } from '../ui';
import { Store } from '../core/store.service';

/** The association's names. Saved with its books, so a new deployment does not overwrite them. */
@Component({
  selector: 'app-association',
  imports: [AppBar, FormsModule],
  template: `
    <app-bar title="Association" [back]="true" />
    <div class="page">
      <label class="f">Full name<input [ngModel]="title()" (ngModelChange)="title.set($event); saved.set(false)" [disabled]="!store.canEdit()"></label>
      <label class="f">Short name (shown on the Home page)<input maxlength="20" [ngModel]="short()" (ngModelChange)="short.set($event); saved.set(false)" [disabled]="!store.canEdit()"></label>
      @if (saved()) { <div class="banner ok">Saved.</div> }
      <button class="btn block" [disabled]="!store.canEdit() || !title().trim() || !short().trim()" (click)="save()">Save</button>
    </div>
  `,
})
export class Association {
  store = inject(Store);
  title = signal(this.store.cfg().appTitle); short = signal(this.store.cfg().tenantName); saved = signal(false);

  save() {
    const appTitle = this.title().trim(), tenantName = this.short().trim();
    this.store.editMaster('Association name', m => { m.settings = { ...m.settings, appTitle, tenantName }; });
    this.saved.set(true);
  }
}
