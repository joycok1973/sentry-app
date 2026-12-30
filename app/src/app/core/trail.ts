import { Injectable, inject, signal } from '@angular/core';
import { NavigationEnd, NavigationStart, Router } from '@angular/router';

/**
 * Counts how many screens the user can go back through, so the top bar knows when to offer Back.
 * Signing in and changing the financial year start again at zero. The count is kept on each browser history entry,
 * so it stays right however the user goes back.
 */
@Injectable({ providedIn: 'root' })
export class Trail {
  private router = inject(Router);
  readonly depth = signal(0);
  private fresh = true;
  private epoch = 0;   // screens seen before the last barrier() cannot be gone back to

  constructor() {
    let popped = false, replaced = false, from = '';
    this.router.events.subscribe(e => {
      if (e instanceof NavigationStart) {
        if (e.navigationTrigger === 'popstate' && (e.restoredState?.['epoch'] ?? 0) !== this.epoch) {
          this.fresh = true;
          this.router.navigateByUrl('/home', { replaceUrl: true });
          return;
        }
        popped = e.navigationTrigger === 'popstate';
        replaced = !!this.router.getCurrentNavigation()?.extras.replaceUrl;
        from = this.router.url;
      } else if (e instanceof NavigationEnd) {
        const restart = this.fresh || /^\/(login|setup|admin)?(\?|$)/.test(from) || e.urlAfterRedirects.startsWith('/login');
        const depth = popped ? history.state?.depth ?? 0 : restart ? 0 : replaced ? this.depth() : this.depth() + 1;
        this.fresh = false;
        this.depth.set(depth);
        history.replaceState({ ...history.state, depth, epoch: this.epoch }, '');
      }
    });
  }

  /** The screen now open becomes a new beginning, e.g. after the financial year changes. */
  barrier() {
    this.epoch = Date.now();
    this.depth.set(0);
    history.replaceState({ ...history.state, depth: 0, epoch: this.epoch }, '');
  }
}
