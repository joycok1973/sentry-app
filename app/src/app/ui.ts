import { Component, ElementRef, Input, Output, EventEmitter, inject, signal } from '@angular/core';
import { Location } from '@angular/common';
import { Store } from './core/store.service';
import { Trail } from './core/trail';

/** A popup from the bottom. It closes only with its Close button or the Esc key, so a stray click cannot lose what was typed. */
@Component({
  selector: 'app-sheet',
  host: { '(document:keydown.escape)': 'escape()' },
  template: `
    <div class="scrim">
      <div class="sheet" role="dialog" aria-modal="true">
        <div class="sheet-top"><button type="button" class="close" (click)="closed.emit()" aria-label="Close">✕</button></div>
        <ng-content />
      </div>
    </div>
  `,
})
export class Sheet {
  @Output() closed = new EventEmitter<void>();
  private el = inject<ElementRef<HTMLElement>>(ElementRef);
  /** With one popup over another, Esc closes only the top one. */
  escape() {
    const open = document.querySelectorAll('app-sheet');
    if (open[open.length - 1] === this.el.nativeElement) this.closed.emit();
  }
}

@Component({
  selector: 'app-bar',
  imports: [Sheet],
  template: `
    <header class="appbar">
      @if (back || backFn || trail.depth() > 0) { <button type="button" class="back-btn" (click)="goBack()" aria-label="Back"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12H5M11 5l-7 7 7 7"/></svg></button> }
      <h1>{{ title }}</h1>
      <ng-content />
      @if (yearButton && store.user()) {
        <button type="button" class="year" title="Change financial year" (click)="openYears()">FY {{ store.fyLabel() }}{{ store.yearClosed() ? ' 🔒' : '' }} ▾</button>
      }
      @if (store.sync()==='saving') { <span class="spin" role="status" aria-label="Saving"></span> }
      @if (store.user()) {
        <span class="who" [title]="'Signed in as ' + store.user()"><span class="av" aria-hidden="true">{{ store.user().charAt(0).toUpperCase() }}</span><span class="nm">{{ store.user() }}</span></span>
      }
    </header>
    @if (choosing()) {
      <app-sheet (closed)="choosing.set(false)">
        <h2 style="font-size:17px;margin-bottom:12px">Financial year</h2>
        <div class="list">
          @for (y of store.years(); track y.fy) {
            <div class="item" role="button" tabindex="0" (click)="choose(y.fy)" (keydown.enter)="choose(y.fy)">
              <div class="main"><div class="t">{{ y.fy }}</div><div class="s">{{ y.status === 'closed' ? '🔒 Closed: read only' : 'Open' }}</div></div>
              @if (y.fy === store.fyLabel()) { <b>✓</b> }
            </div>
          }
        </div>
      </app-sheet>
    }
    @if (store.user() && store.yearClosed()) { <div class="banner" style="margin:8px 16px 0">{{ store.fyLabel() }} is closed: read only.</div> }
    @if (store.sync()==='error') { <div class="banner err" style="margin:8px 16px 0">{{ store.syncMsg() }}</div> }
  `,
  styles: [`
    .year { background: rgba(255,255,255,.22); color: inherit; border: 0; border-radius: 10px; padding: 7px 10px; font: inherit; font-size: 14px; font-weight: 600; white-space: nowrap; cursor: pointer; }
    .chip { background: rgba(255,255,255,.2) !important; color: #fff !important; }
    .who { flex: none; display: flex; align-items: center; gap: 8px; max-width: 34vw; padding: 4px 12px 4px 4px; border-radius: 99px; background: rgba(255,255,255,.28); }
    .who .av { flex: none; width: 34px; height: 34px; border-radius: 50%; display: grid; place-items: center; background: var(--brand-ink); color: var(--brand); font-size: 16px; font-weight: 700; }
    .who .nm { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 14px; font-weight: 600; text-transform: capitalize; }
  `],
})
export class AppBar {
  @Input() title = '';
  @Input() back = false;
  /** The button that changes the financial year; only Home has it. */
  @Input() yearButton = false;
  /** A step back inside the screen (reports), taken before leaving it. */
  @Input() backFn?: () => void;
  trail = inject(Trail);
  goBack() { if (this.backFn) this.backFn(); else this.loc.back(); }
  store = inject(Store);
  loc = inject(Location);
  choosing = signal(false);
  openYears() { this.store.loadYears(true).catch(() => {}); this.choosing.set(true); }
  choose(fy: string) { this.choosing.set(false); this.store.switchYear(fy); }
}
