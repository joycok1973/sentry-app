import { Component, Input, Output, EventEmitter, inject } from '@angular/core';
import { Location } from '@angular/common';
import { Store } from './core/store.service';

@Component({
  selector: 'app-bar',
  template: `
    <header class="appbar">
      @if (back) { <button class="icon-btn" (click)="loc.back()" aria-label="Back">‹</button> }
      <h1>{{ title }}</h1>
      <ng-content />
      <span class="chip" [class.warn]="store.sync()==='pending'||store.sync()==='saving'" [class.red]="store.sync()==='error'||store.sync()==='offline'"
        [class.green]="store.sync()==='synced'" style="margin:0">{{ label() }}</span>
    </header>
    @if (store.sync()==='error') { <div class="banner err" style="margin:8px 16px 0">{{ store.syncMsg() }} <a (click)="store.flush()"><b>Retry</b></a></div> }
  `,
  styles: [`.chip { background: rgba(255,255,255,.2) !important; color: #fff !important; }`],
})
export class AppBar {
  @Input() title = '';
  @Input() back = false;
  store = inject(Store);
  loc = inject(Location);
  label() {
    return ({ synced: 'Synced', pending: 'Saving…', saving: 'Saving…', offline: 'Offline', error: 'Sync error' } as const)[this.store.sync()];
  }
}

@Component({
  selector: 'app-sheet',
  template: `
    <div class="scrim" (click)="closed.emit()">
      <div class="sheet" (click)="$event.stopPropagation()">
        <div class="grab"></div>
        <ng-content />
      </div>
    </div>
  `,
})
export class Sheet { @Output() closed = new EventEmitter<void>(); }
