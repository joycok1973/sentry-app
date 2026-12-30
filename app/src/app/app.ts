import { Component, DestroyRef, inject, signal } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { SwUpdate } from '@angular/service-worker';
import { VersionService } from './core/version.service';
import { Store } from './core/store.service';
import { Trail } from './core/trail';
import { Busy } from './core/busy';
import { APP_VERSION } from './version';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet],
  template: `
    @if (ver.latest()) {
      <div class="page" style="text-align:center;padding-top:calc(80px + env(safe-area-inset-top))">
        <h2>Update required</h2>
        <p>This is version {{ current }}. Version {{ ver.latest() }} is available.<br><span class="muted">Anything not yet saved will need to be entered again.</span></p>
        <button class="btn block" [disabled]="busy()" (click)="update()">{{ busy() ? 'Updating…' : 'Update' }}</button>
      </div>
    } @else if (ready()) { <router-outlet /> }
    @if (server.shown.wait()) {
      <div class="wait" role="status" aria-label="Please wait"><div class="box"><span class="ring"></span><svg class="coin" viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2.5 4 5.5v6c0 4.8 3.4 8.6 8 10 4.6-1.4 8-5.2 8-10v-6z"/><path d="M9 7v10M12 7v10M15 7v10M6.8 9.5h10.4M6.8 13.5h10.4" stroke-width="1.3"/></svg></div></div>
    }
    @if (server.shown.save()) {
      <div class="progress"></div>
      <div class="saving-note" role="status" aria-label="Saving">
        <svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M7 18a4.5 4.5 0 0 1-.6-8.96 6 6 0 0 1 11.6 1.5A3.75 3.75 0 0 1 17.5 18"/>
          <path class="rise" d="M12 20v-7m-3 2.8 3-3 3 3"/>
        </svg>
      </div>
    }
    @if (store.offline()) {
      <!-- covers the screen rather than replacing it, so half-typed entries survive a short break -->
      <div class="page" style="position:fixed;inset:0;z-index:1000;max-width:none;background:var(--bg);text-align:center;padding-top:calc(80px + env(safe-area-inset-top))">
        <h2>Cannot reach the server</h2>
        <p class="muted">Check your internet connection. This app works only while connected.</p>
        <button class="btn block" style="max-width:320px;margin:0 auto" (click)="store.retry()">Retry</button>
      </div>
    }
  `,
})
export class App {
  ver = inject(VersionService);
  server = inject(Busy);
  store = inject(Store);
  private trail = inject(Trail);   // created here so it sees every screen change
  current = APP_VERSION;
  ready = signal(false); busy = signal(false);
  constructor() {
    // the saved copy of the screens opens first; once a newer one has downloaded, switch to it (not while signed in)
    const sw = inject(SwUpdate);
    if (sw.isEnabled) sw.versionUpdates.subscribe(e => { if (e.type === 'VERSION_READY' && !this.store.user()) location.reload(); });
    this.ver.outdated().then(() => this.ready.set(true));
    // an app left open in the background checks again when it comes back
    const back = () => { if (document.visibilityState === 'visible') this.ver.outdated(); };
    document.addEventListener('visibilitychange', back);
    inject(DestroyRef).onDestroy(() => document.removeEventListener('visibilitychange', back));
  }
  update() { this.busy.set(true); this.ver.update(); }
}
