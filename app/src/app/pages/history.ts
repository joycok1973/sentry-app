import { Component, inject, signal } from '@angular/core';
import { AppBar } from '../ui';
import { Store } from '../core/store.service';
import { CommitInfo, GithubService } from '../core/github.service';
import { describeChanges, Doc } from '../core/history';

interface Save extends CommitInfo { open: boolean; busy: boolean; lines?: string[]; error?: string; }
const PAGE = 30;

/** Who saved what, and when: read from the data repository's commits, only when this screen is opened. */
@Component({
  selector: 'app-history',
  imports: [AppBar],
  template: `
    <app-bar title="History" [back]="true" />
    <div class="page">
      <p class="muted" style="margin-top:0">Every save, newest first. Tap one to see what changed.</p>
      @if (error()) { <div class="banner err">{{ error() }}</div> }
      <div class="list">
        @for (s of saves(); track s.sha) {
          <div class="item" style="display:block" (click)="toggle(s)">
            <div class="t" style="white-space:normal">{{ s.message }}</div>
            <div class="s">{{ when(s.date) }} · {{ s.user }}</div>
            @if (s.open) {
              <div style="margin-top:8px;font-size:13px;word-break:break-word">
                @if (s.busy) { <span class="spin"></span> Reading… }
                @if (s.error) { <span class="out">{{ s.error }}</span> }
                @for (l of s.lines; track $index) { <div style="padding:4px 0;border-top:1px solid var(--line)">{{ l }}</div> }
                @if (s.lines && !s.lines.length) { <span class="muted">No visible change to entries, flats or account heads.</span> }
              </div>
            }
          </div>
        } @empty { @if (!busy() && !error()) { <div class="empty">No history yet.</div> } }
      </div>
      @if (busy()) { <p style="text-align:center"><span class="spin"></span> Loading…</p> }
      @else if (more()) { <button class="btn ghost block" style="margin-top:12px" (click)="load()">Load more</button> }
    </div>
  `,
})
export class History {
  private gh = inject(GithubService);
  private store = inject(Store);
  saves = signal<Save[]>([]); busy = signal(false); more = signal(false); error = signal('');
  private page = 0;

  constructor() { this.load(); }

  when = (iso: string) => new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });

  async load() {
    this.busy.set(true); this.error.set('');
    try {
      const list = await this.gh.listCommits(this.page + 1, PAGE);
      this.page++;
      this.saves.update(a => [...a, ...list.map(c => ({ ...c, open: false, busy: false }))]);
      this.more.set(list.length === PAGE);
    } catch (e) { this.error.set(e instanceof Error ? e.message : 'Could not read the history'); }
    finally { this.busy.set(false); }
  }

  async toggle(s: Save) {
    const set = (p: Partial<Save>) => this.saves.update(a => a.map(x => x.sha === s.sha ? { ...x, ...p } : x));
    if (s.open) { set({ open: false }); return; }
    set({ open: true });
    if (s.lines || s.busy) return;
    set({ busy: true, error: undefined });
    try {
      const { parent, files } = await this.gh.commitFiles(s.sha);
      const read = async (path: string, ref: string | undefined): Promise<Doc> => {
        const f = ref ? await this.gh.getFile(path, ref) : null;
        return f ? JSON.parse(f.text) as Doc : {};
      };
      const lines: string[] = [];
      for (const path of files) {
        if (!/^(master|fy-\d{4}-\d{2})\.json$/.test(path)) { lines.push(`File: ${path}`); continue; }
        const [before, after] = await Promise.all([read(path, parent), read(path, s.sha)]);
        lines.push(...describeChanges(before, after, id => this.store.ledgerName(id)));
      }
      set({ lines, busy: false });
    } catch (e) { set({ busy: false, error: e instanceof Error ? e.message : 'Could not read this change' }); }
  }
}
