import { Component, DestroyRef, inject, signal } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { ConfigService } from './core/config.service';
import { VersionService } from './core/version.service';
import { APP_VERSION } from './version';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet],
  template: `
    @if (ver.latest()) {
      <div class="page" style="text-align:center;padding-top:calc(80px + env(safe-area-inset-top))">
        <h2>Update required</h2>
        <p>This is version {{ current }}. Version {{ ver.latest() }} is available.<br><span class="muted">Changes saved on this device are kept and upload after the update.</span></p>
        <button class="btn block" [disabled]="busy()" (click)="update()">{{ busy() ? 'Updating…' : 'Update' }}</button>
      </div>
    } @else if (ready()) { <router-outlet /> }
  `,
})
export class App {
  ver = inject(VersionService);
  current = APP_VERSION;
  ready = signal(false); busy = signal(false);
  constructor() {
    const cfg = inject(ConfigService);
    cfg.load().then(async () => { document.title = cfg.cfg.appTitle; await this.ver.outdated(); this.ready.set(true); });
    // an app left open in the background checks again when it comes back
    const back = () => { if (document.visibilityState === 'visible') this.ver.outdated(); };
    document.addEventListener('visibilitychange', back);
    inject(DestroyRef).onDestroy(() => document.removeEventListener('visibilitychange', back));
  }
  update() { this.busy.set(true); this.ver.update(); }
}
