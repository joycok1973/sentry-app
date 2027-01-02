import { ReportNav } from '../core/report-nav';
import { Component, DestroyRef, ElementRef, inject, signal, viewChild } from '@angular/core';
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
    <nav class="tabs" #bar>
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
  private bar = viewChild<ElementRef<HTMLElement>>('bar');
  constructor() {
    this.keepBarDown();
    const sw = inject(SwUpdate);
    if (sw.isEnabled) {
      sw.versionUpdates.subscribe(e => { if (e.type === 'VERSION_READY') this.updateReady.set(true); });
      sw.checkForUpdate().catch(() => undefined);
    }
  }
  reload() { location.reload(); }

  /**
   * A phone that has had the app in the background can come back with the bottom bar left part way up the screen.
   * On return, and when the visible area changes (the keyboard closing), the bar is laid out afresh.
   */
  private keepBarDown() {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const pin = () => {
      const bar = this.bar()?.nativeElement;
      if (!bar || document.visibilityState !== 'visible') return;
      bar.style.display = 'none';
      void bar.offsetHeight;   // makes the browser drop the old position
      bar.style.display = '';
      scrollBy(0, 1); scrollBy(0, -1);
    };
    // the screen takes a moment to settle after returning, so it is done again shortly after
    const later = () => { requestAnimationFrame(pin); clearTimeout(timer); timer = setTimeout(pin, 400); };
    const targets: [EventTarget, string][] = [[document, 'visibilitychange'], [window, 'pageshow'], [window, 'focus'], [window, 'orientationchange'], [document, 'focusout']];
    if (window.visualViewport) targets.push([window.visualViewport, 'resize']);
    for (const [target, type] of targets) target.addEventListener(type, later);
    inject(DestroyRef).onDestroy(() => { clearTimeout(timer); for (const [target, type] of targets) target.removeEventListener(type, later); });
  }
}
