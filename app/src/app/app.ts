import { Component, inject, signal } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { ConfigService } from './core/config.service';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet],
  template: `@if (ready()) { <router-outlet /> }`,
})
export class App {
  ready = signal(false);
  constructor() {
    const cfg = inject(ConfigService);
    cfg.load().then(() => { document.title = cfg.cfg.appTitle; this.ready.set(true); });
  }
}
