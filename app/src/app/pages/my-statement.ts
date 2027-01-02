import { Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { ApiService, AuthError, OwnerBooks } from '../core/api.service';
import { ConfigService } from '../core/config.service';
import { buildLines } from '../core/ledger-engine';
import { buildStatement, payments } from '../core/statement';
import { applyStatus } from '../core/reconcile';
import { FlatStatement, flatStatementCsv, flatStatementTitle, StatementTab } from './flat-statement';
import { ownerSession } from '../core/owner-session';
import { ShareButtons } from '../core/share-buttons';
import { fyRange, money, periodText, todayIso } from '../core/utils';

/** All a flat owner sees: what their flat owes, and its statement. */
@Component({
  selector: 'app-my-statement',
  imports: [ShareButtons, FlatStatement],
  template: `
    <header class="appbar">
      <h1>My statement</h1>
      @if (st()) {
        <button type="button" class="round-btn" (click)="csv()" aria-label="Download CSV" title="Download CSV"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 11l5 5 5-5M5 20h14"/></svg></button>
        <app-share [csv]="shareRows" [heading]="title()" [period]="period()" />
      }
    </header>
    <div class="page">
      @if (error()) { <div class="banner err">{{ error() }}</div> <button class="btn block" (click)="load()">Try again</button> }
      @if (books(); as b) {
        <p class="muted" style="margin:0 0 10px">{{ b.title || session?.name }}</p>
        <div class="row-btns" style="margin-bottom:12px">
          @if (b.master.flats.length > 1) {
            <select class="in" aria-label="Flat" (change)="picked.set($any($event.target).value)">
              <option value="" [selected]="shown().length > 1">All my flats</option>
              @for (f of b.master.flats; track f.flatNo) { <option [value]="f.flatNo" [selected]="shown().length === 1 && f.flatNo === shown()[0]">Flat {{ f.flatNo }}</option> }
            </select>
          }
          @if (b.years.length > 1) {
            <select class="in" aria-label="Financial year" (change)="load($any($event.target).value)">
              @for (y of b.years; track y) { <option [value]="y" [selected]="y === b.data.fy">{{ y }}</option> }
            </select>
          }
        </div>
        @if (st(); as s) {
          <app-flat-statement [st]="s" [paid]="paid()" [flats]="shown()" [year]="b.data.fy" [owner]="owner()"
            [names]="b.accounts" [readonly]="true" [(tab)]="tab" />
        } @else { <div class="empty">No flat is linked to this login. Please contact the association.</div> }
      }
      <button class="btn ghost block" style="margin-top:12px" (click)="signOut()">Sign out</button>
    </div>
  `,
})
export class MyStatement {
  private api = inject(ApiService);
  private cfg = inject(ConfigService);
  private router = inject(Router);
  session = ownerSession.get();
  books = signal<OwnerBooks | null>(null); error = signal(''); picked = signal('');
  
  /** The one flat picked, or all of them together, which is what an owner of several first sees. */
  shown = computed(() => {
    const flats = (this.books()?.master.flats ?? []).map(f => f.flatNo);
    return flats.includes(this.picked()) ? [this.picked()] : flats;
  });
  label = computed(() => (this.shown().length > 1 ? 'Flats ' : 'Flat ') + this.shown().join(', '));
  private range = computed(() => fyRange(this.books()!.data.fy, this.books()!.startMonth));
  /** Worked out by the same rules as the association's own books, from the part of them that concerns these flats. */
  st = computed(() => {
    const b = this.books(), flats = this.shown();
    if (!b || !flats.length) return null;
    const lines = buildLines(b.master, b.data, this.range().from);
    return applyStatus(buildStatement(lines, 'MAINT_RECV', '0000-01-01', this.range().to, flats), lines, flats, this.range().to, b.matches ?? [], money);
  });

  owner = computed(() => this.books()?.master.flats.find(f => f.flatNo === this.shown()[0])?.ownerName || this.label());

  tab = signal<StatementTab>('statement');
  paid = computed(() => {
    const b = this.books();
    return b ? payments(buildLines(b.master, b.data, this.range().from), this.shown(), this.range().from, this.range().to, b.paidInFull) : [];
  });

  period = () => {
    const first = this.st()?.rows[0]?.date, { from, to } = this.range(), today = todayIso();
    return periodText(first && first < from ? first : from, today > to ? to : today < from ? from : today);
  };
  shareRows = () => this.csv();

  constructor() { this.load(); }

  async load(fy?: string) {
    if (!this.session) { this.router.navigateByUrl('/login'); return; }
    this.error.set('');
    try {
      const b = await this.api.ownerStatement(this.session.token, fy);
      this.cfg.setNames(b.title || this.session.name, this.session.code);
      this.cfg.setStartMonth(b.startMonth);
      this.books.set(b);
    } catch (e) {
      if (e instanceof AuthError) { ownerSession.clear(); this.router.navigateByUrl('/login'); return; }
      this.error.set(e instanceof Error ? e.message : 'Could not read the statement');
    }
  }

  async signOut() {
    if (this.session) await this.api.ownerLogout(this.session.token).catch(() => {});
    ownerSession.clear();
    await this.router.navigateByUrl('/login');
  }

  title = () => flatStatementTitle(this.shown(), this.tab());
  csv() { flatStatementCsv(this.tab(), this.shown(), this.books()!.data.fy, this.st()!, this.paid()); }
}
