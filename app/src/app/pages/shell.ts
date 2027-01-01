import { ReportNav } from '../core/report-nav';
import { Component, inject, signal } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { SwUpdate } from '@angular/service-worker';
import { Store } from '../core/store.service';

@Component({
  selector: 'app-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  template: `
    @if (updateReady()) {
      <div class="banner ok update-bar" style="position:sticky;top:0;z-index:20;margin:0;border-radius:0;display:flex;justify-content:space-between;align-items:center;gap:8px">
        <span>A new version of the app is ready.</span>
        <button class="btn small" (click)="reload()">Update</button>
      </div>
    }
    @if (!store.switching()) { <router-outlet /> }
    <nav class="tabs">
      <a routerLink="/home" routerLinkActive="active"><span class="ic">⌂</span>Home</a>
      <a routerLink="/txns" routerLinkActive="active"><span class="ic">☰</span>Entries</a>
      @if (store.perm() !== 'read') { <a routerLink="/import" routerLinkActive="active" class="fab"><span class="ic">⇪</span>Upload</a> }
      <a routerLink="/reports" routerLinkActive="active" (click)="reports.home()"><span class="ic">▤</span>Reports</a>
      <a routerLink="/more" routerLinkActive="active"><span class="ic">≡</span>More</a>
    </nav>
  `,
})
export class Shell {
  reports = inject(ReportNav);
  store = inject(Store);
  updateReady = signal(false);
  constructor() {
    const sw = inject(SwUpdate);
    if (sw.isEnabled) {
      sw.versionUpdates.subscribe(e => { if (e.type === 'VERSION_READY') this.updateReady.set(true); });
      sw.checkForUpdate().catch(() => undefined);
    }
  }
  reload() { location.reload(); }
}
