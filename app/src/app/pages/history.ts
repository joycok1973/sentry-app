import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AppBar } from '../ui';
import { ApiService, Change, SaveGroup } from '../core/api.service';
import { downloadCsv } from '../core/utils';
import { ShareButtons } from '../core/share-buttons';

/** One record in one save, with the fields that changed on it. */
interface Entry { area: string; action: Change['action']; item: string; fy?: string; fields: Change[]; }
interface Card extends SaveGroup { day: string; time: string; entries: Entry[]; open: boolean; }
const PAGE = 30, FIRST = 4;

/** Who changed what, and when: read from the server's change log, only when this screen is opened. */
@Component({
  selector: 'app-history',
  imports: [AppBar, FormsModule, ShareButtons],
  template: `
    <app-bar title="History" [back]="true">
      <button type="button" class="round-btn" (click)="csv()" aria-label="Download CSV" title="Download CSV"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 11l5 5 5-5M5 20h14"/></svg></button>
      <app-share [csv]="shareRows" [heading]="'History'" />
    </app-bar>
    <div class="page">
      <label class="f">Search<input type="search" placeholder="Flat, name, amount…" [ngModel]="q()" (ngModelChange)="search($event)"></label>
      <div style="display:flex;gap:8px">
        <label class="f" style="flex:1">What
          <select [ngModel]="area()" (ngModelChange)="area.set($event); reload()">
            <option value="">Everything</option>
            @for (a of areas(); track a) { <option [value]="a">{{ a }}</option> }
          </select>
        </label>
        <label class="f" style="flex:1">Who
          <select [ngModel]="user()" (ngModelChange)="user.set($event); reload()">
            <option value="">Everyone</option>
            @for (u of users(); track u) { <option [value]="u">{{ u }}</option> }
          </select>
        </label>
      </div>
      @if (error()) { <div class="banner err">{{ error() }}</div> }

      @for (c of cards(); track c.id; let i = $index) {
        @if (i === 0 || cards()[i - 1].day !== c.day) { <h3 class="muted" style="font-size:13px;margin:14px 2px 6px">{{ c.day }}</h3> }
        <div class="card">
          <div style="display:flex;justify-content:space-between;gap:8px;font-size:13px">
            <b>{{ c.user }}</b><span class="muted">{{ c.time }}</span>
          </div>
          @if (c.message?.startsWith('Restore')) { <div class="muted" style="font-size:13px">{{ c.message }}</div> }
          @for (e of c.open ? c.entries : c.entries.slice(0, first); track $index) {
            <div style="padding:8px 0 0;margin-top:8px;border-top:1px solid var(--line);font-size:14px;word-break:break-word">
              <span class="chip" [class.green]="e.action === 'Added'" [class.red]="e.action === 'Deleted'">{{ e.action }}</span>
              <span class="muted" style="font-size:12.5px">{{ e.area }}@if (e.fy) { · {{ e.fy }} }</span>
              <div style="font-weight:550;margin-top:2px">{{ e.item }}</div>
              @for (f of e.fields; track $index) {
                @if (f.field) {
                  <div style="font-size:13px">{{ f.field }}:
                    @if (f.old) { <span class="muted" style="text-decoration:line-through">{{ f.old }}</span> → }
                    <b>{{ f.now ?? 'removed' }}</b>
                  </div>
                }
              }
            </div>
          }
          @if (c.entries.length > first) {
            <button class="btn ghost small" style="margin-top:10px" (click)="toggle(c)">{{ c.open ? 'Show less' : 'Show all ' + c.entries.length }}</button>
          }
          @if (c.total > c.changes.length) { <div class="muted" style="font-size:12.5px;margin-top:6px">{{ c.total - c.changes.length }} more changes in this save are not listed here.</div> }
        </div>
      } @empty { @if (!busy() && !error()) { <div class="empty">{{ q() || area() || user() ? 'Nothing matches.' : 'No changes yet.' }}</div> } }

      @if (busy()) { <p style="text-align:center" role="status" aria-label="Loading"><span class="spin"></span></p> }
      @else if (more()) { <button class="btn ghost block" style="margin-top:12px" (click)="load()">Load more</button> }
    </div>
  `,
})
export class History {
  shareRows = () => this.csv();
  private api = inject(ApiService);
  readonly first = FIRST;
  cards = signal<Card[]>([]); busy = signal(false); more = signal(false); error = signal('');
  q = signal(''); area = signal(''); user = signal(''); areas = signal<string[]>([]); users = signal<string[]>([]);
  private page = 0;
  private request = 0;
  private typing?: ReturnType<typeof setTimeout>;

  constructor() {
    this.api.historyFilters().then(f => { this.areas.set(f.areas); this.users.set(f.users); }).catch(() => {});
    this.load();
  }

  search(text: string) {
    this.q.set(text);
    clearTimeout(this.typing);
    this.typing = setTimeout(() => this.reload(), 400);
  }

  reload() { this.page = 0; this.cards.set([]); this.more.set(false); this.load(); }

  async load() {
    const mine = ++this.request;   // a newer filter makes this answer out of date
    this.busy.set(true); this.error.set('');
    try {
      const list = await this.api.history(this.page + 1, { area: this.area(), user: this.user(), q: this.q() });
      if (mine !== this.request) return;
      this.page++;
      this.cards.update(a => [...a, ...list.map(card)]);
      this.more.set(list.length === PAGE);
    } catch (e) { if (mine === this.request) this.error.set(e instanceof Error ? e.message : 'Could not read the history'); }
    finally { if (mine === this.request) this.busy.set(false); }
  }

  /** Everything matching the search and filters, not only the cards already loaded. */
  async csv() {
    this.busy.set(true); this.error.set('');
    try {
      const rows: string[][] = [['When', 'Who', 'Action', 'What', 'Year', 'Item', 'Field', 'Was', 'Now']];
      const filters = { area: this.area(), user: this.user(), q: this.q() };
      for (let page = 1; ; page++) {
        const list = await this.api.history(page, filters);
        for (const g of list) for (const c of g.changes)
          rows.push([new Date(g.at).toLocaleString('en-IN'), g.user, c.action, c.area, c.fy ?? '', c.item, c.field ?? '', c.old ?? '', c.now ?? '']);
        if (list.length < PAGE) break;
      }
      downloadCsv('history.csv', rows);
    } catch (e) { this.error.set(e instanceof Error ? e.message : 'Could not read the history'); }
    finally { this.busy.set(false); }
  }

  toggle(c: Card) { this.cards.update(a => a.map(x => x.id === c.id ? { ...x, open: !x.open } : x)); }
}

function card(g: SaveGroup): Card {
  const at = new Date(g.at), entries: Entry[] = [];
  for (const c of g.changes) {
    const last = entries[entries.length - 1];
    if (last && c.field && last.item === c.item && last.area === c.area && last.action === c.action) last.fields.push(c);
    else entries.push({ area: c.area, action: c.action, item: c.item, fy: c.fy, fields: [c] });
  }
  return {
    ...g, entries, open: false,
    day: at.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }),
    time: at.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }),
  };
}
