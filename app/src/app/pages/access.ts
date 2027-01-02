import { Component, inject, signal } from '@angular/core';
import { AppBar } from '../ui';
import { AccessRow, ApiService } from '../core/api.service';
import { downloadCsv, dispDay, periodText } from '../core/utils';
import { ShareButtons } from '../core/share-buttons';

interface Line extends AccessRow { day: string; time: string; }

/** Who signed in, what they opened and what they filtered by: read from the server, by admins only. */
@Component({
  selector: 'app-access',
  imports: [AppBar, ShareButtons],
  template: `
    <app-bar title="Access log" [back]="true">
      <button type="button" class="round-btn" (click)="csv()" aria-label="Download CSV" title="Download CSV"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 11l5 5 5-5M5 20h14"/></svg></button>
      <app-share [csv]="shareRows" [heading]="'Access log'" [period]="period()" />
    </app-bar>
    <div class="page">
      <div class="row-btns">
        <label class="f" style="flex:1">Who
          <select (change)="user.set($any($event.target).value); reload()">
            <option value="">Everyone</option>
            @for (u of users(); track u) { <option [value]="u" [selected]="u === user()">{{ u }}</option> }
          </select></label>
        <label class="f" style="flex:1">What
          <select (change)="what.set($any($event.target).value); reload()">
            <option value="">Everything</option>
            @for (e of events; track e) { <option [value]="e">{{ e }}</option> }
          </select></label>
      </div>
      <div class="row-btns">
        <label class="f" style="flex:1">From<input type="date" [value]="from()" (change)="from.set($any($event.target).value); reload()"></label>
        <label class="f" style="flex:1">To<input type="date" [value]="to()" (change)="to.set($any($event.target).value); reload()"></label>
      </div>
      @if (error()) { <div class="banner err">{{ error() }}</div> }

      @for (l of lines(); track l.id; let i = $index) {
        @if (i === 0 || lines()[i - 1].day !== l.day) { <h3 class="muted" style="font-size:13px;margin:14px 2px 6px">{{ l.day }}</h3> }
        <div class="card" style="padding:10px 12px;margin-bottom:6px;font-size:14px;word-break:break-word">
          <div style="display:flex;justify-content:space-between;gap:8px;font-size:13px"><b>{{ l.user }}</b><span class="muted">{{ l.time }}</span></div>
          <div style="margin-top:4px">
            <span class="chip" [class.green]="l.event === 'Signed in'" [class.red]="l.event === 'Sign-in failed'">{{ l.event }}</span>
            <span style="margin-left:6px">{{ l.screen }}@if (l.screen && l.detail) { · }{{ l.detail }}</span>
          </div>
          @if (l.event === 'Signed in' || l.event === 'Sign-in failed') { <div class="muted" style="font-size:12px;margin-top:2px">From {{ l.address }}</div> }
        </div>
      } @empty { @if (!busy() && !error()) { <div class="empty">{{ user() || what() || from() || to() ? 'Nothing matches.' : 'Nothing recorded yet.' }}</div> } }

      @if (busy()) { <p style="text-align:center" role="status" aria-label="Loading"><span class="spin"></span></p> }
      @else if (more()) { <button class="btn ghost block" style="margin-top:12px" (click)="load()">Load more</button> }
    </div>
  `,
})
export class Access {
  private api = inject(ApiService);
  readonly events = ['Signed in', 'Signed out', 'Exit', 'Sign-in failed', 'Screen', 'Filter'];
  lines = signal<Line[]>([]); users = signal<string[]>([]); more = signal(false); busy = signal(false); error = signal('');
  user = signal(''); what = signal(''); from = signal(''); to = signal('');
  private asked = 0;
  shareRows = () => this.csv();

  constructor() { this.load(); }

  reload() { this.lines.set([]); this.load(); }

  async load() {
    const mine = ++this.asked;
    this.busy.set(true); this.error.set('');
    try {
      const r = await this.api.accessLog({ ...this.query(), before: this.lines().at(-1)?.id, take: 10 });
      if (mine !== this.asked) return;   // the filters changed while this was on its way
      this.users.set(r.users); this.more.set(r.more);
      this.lines.update(a => [...a, ...r.rows.map(x => this.line(x))]);
    } catch (e) { if (mine === this.asked) this.error.set(e instanceof Error ? e.message : 'Could not read the log'); }
    finally { if (mine === this.asked) this.busy.set(false); }
  }

  period() {
    const from = this.from(), to = this.to();
    return from && to ? periodText(from, to) : from ? `Period: from ${dispDay(from + 'T00:00')}` : to ? `Period: up to ${dispDay(to + 'T00:00')}` : 'All dates';
  }
  private query() {
    // the days picked are this device's; the server keeps times in UTC
    const start = (day: string, add = 0) => { if (!day) return ''; const d = new Date(`${day}T00:00:00`); d.setDate(d.getDate() + add); return d.toISOString(); };
    return { user: this.user(), what: this.what(), from: start(this.from()), to: start(this.to(), 1) };
  }
  private line(x: AccessRow): Line {
    const at = new Date(x.at);
    return { ...x, day: dispDay(at), time: at.toLocaleTimeString('en-IN', { timeStyle: 'medium' }) };
  }

  /** Everything that matches the filters, not only what is on screen; the latest 5,000 at most. */
  async csv() {
    this.error.set('');
    try {
      const query = this.query(), all: Line[] = [];
      for (let more = true; more && all.length < 5000;) {
        const r = await this.api.accessLog({ ...query, before: all.at(-1)?.id, take: 500 });
        all.push(...r.rows.map(x => this.line(x)));
        more = r.more;
      }
      downloadCsv('access-log.csv', [['Date', 'Time', 'User', 'What', 'Screen', 'Details', 'Address'],
        ...all.map(l => [l.day, l.time, l.user, l.event, l.screen, l.detail, l.address])]);
    } catch (e) { this.error.set(e instanceof Error ? e.message : 'Could not read the log'); }
  }
}
