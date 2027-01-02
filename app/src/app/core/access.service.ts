import { Injectable, inject } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { AccessEvent, ApiService } from './api.service';

const SCREENS: Record<string, string> = {
  home: 'Home', txns: 'Entries', import: 'Upload statement', reports: 'Reports', users: 'Users', backup: 'Backup and restore',
  years: 'Financial years', more: 'More', entry: 'Manual entry', association: 'Association', history: 'History', vendors: 'Parties',
  'vendor-statements': 'Party statements', 'saved-dues': 'Saved reports', invoices: 'Receivables & Payables', flats: 'Flat statement',
  reconcile: 'Reconciliation', outstanding: 'Outstanding', ledgers: 'Account heads', opening: 'Opening balance', fds: 'Deposits', access: 'Access log',
};
/** Screens whose boxes narrow what is shown. Elsewhere they are data being entered, which is not recorded here. */
const FILTERED = ['txns', 'reports', 'invoices', 'vendors', 'vendor-statements', 'saved-dues', 'history', 'flats', 'opening'];

/**
 * Tells the server what the signed-in user looks at: screens opened, filters applied, signing out and closing the app.
 * Lines are sent a few at a time, quietly; one that cannot be sent is dropped rather than getting in the way.
 */
@Injectable({ providedIn: 'root' })
export class AccessTrail {
  private api = inject(ApiService);
  private router = inject(Router);
  private queue: { event: string; screen: string; detail: string; time: number }[] = [];
  private timer?: ReturnType<typeof setTimeout>;
  private typing = new Map<Element, ReturnType<typeof setTimeout>>();
  private last = '';

  constructor() {
    this.router.events.subscribe(e => {
      if (!(e instanceof NavigationEnd) || !SCREENS[this.page()]) return;
      const flat = this.page() === 'flats' ? decodeURIComponent(this.router.url.split(/[/?]/)[2] ?? '') : '';
      this.note('Screen', SCREENS[this.page()], flat);
    });
    document.addEventListener('change', e => this.changed(e.target as HTMLElement), true);
    document.addEventListener('input', e => this.typed(e.target as HTMLElement), true);
    document.addEventListener('click', e => this.picked(e.target as HTMLElement), true);
    addEventListener('pagehide', () => { if (this.api.token) { this.note('Exit', '', 'app closed or reloaded'); this.flush(); } });
  }

  private page = () => this.router.url.split(/[/?]/)[1] ?? '';
  /** True for a control that narrows a list, not one in a pop-up form. */
  private isFilter = (el: Element) => FILTERED.includes(this.page()) && !!el.closest('.page') && !el.closest('app-sheet');
  private isSearch = (el: Element) => el instanceof HTMLInputElement && (el.type === 'search' || el.classList.contains('searchbox') || !!el.closest('.searchbox'));

  private labelOf(el: Element) {
    const label = el.closest('label');
    const own = label && [...label.childNodes].filter(n => n.nodeType === Node.TEXT_NODE).map(n => n.textContent!.trim()).join(' ').trim();
    return own || el.getAttribute('aria-label') || el.getAttribute('placeholder') || '';
  }

  private changed(el: HTMLElement) {
    if (!this.isFilter(el)) return;
    if (el instanceof HTMLSelectElement) this.filter(this.labelOf(el), el.selectedOptions[0]?.textContent?.trim() ?? '');
    else if (el instanceof HTMLInputElement && (el.type === 'date' || el.type === 'month')) this.filter(this.labelOf(el), el.value);
  }

  /** A search is recorded once the typing stops, not letter by letter. */
  private typed(el: HTMLElement) {
    if (!this.isFilter(el) || !this.isSearch(el)) return;
    const box = el as HTMLInputElement, screen = SCREENS[this.page()];
    clearTimeout(this.typing.get(el));
    this.typing.set(el, setTimeout(() => { this.typing.delete(el); if (box.value.trim()) this.note('Filter', screen, `Search: ${box.value.trim()}`); }, 1500));
  }

  /** The row of choices at the top of a screen, such as All / To tag / Tagged. */
  private picked(el: HTMLElement) {
    const button = el.closest('.seg button');
    if (button && this.isFilter(button)) this.filter('Show', button.textContent?.trim() ?? '');
  }

  private filter(label: string, value: string) { this.note('Filter', SCREENS[this.page()] ?? '', label ? `${label}: ${value}` : value); }

  note(event: string, screen = '', detail = '') {
    if (!this.api.token) return;
    // the same screen reached twice in a row, by a change of its address alone, is one visit
    const key = `${event}|${screen}|${detail}`;
    if (event === 'Screen' && key === this.last) return;
    this.last = key;
    this.queue.push({ event, screen, detail: detail.slice(0, 500), time: Date.now() });
    this.timer ??= setTimeout(() => this.flush(), 5000);
  }

  /** Sends what is waiting. Awaited before signing out, while the session is still good. */
  async flush() {
    clearTimeout(this.timer); this.timer = undefined;
    const lines = this.queue.splice(0);
    if (!lines.length || !this.api.token) return;
    const now = Date.now(), events: AccessEvent[] = lines.map(({ time, ...e }) => ({ ...e, ago: now - time }));
    await this.api.addAccess(events).catch(() => {});
  }

  reset() { this.queue = []; this.last = ''; }
}
