import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { AppBar } from '../ui';
import { ApiService, DuesReport } from '../core/api.service';
import { Store } from '../core/store.service';
import { dispDate, downloadCsv, money } from '../core/utils';
import { ShareButtons } from '../core/share-buttons';

/** Flat dues reports saved earlier: the list, or one of them (?id=). They show what was saved, not today's books. */
@Component({
  selector: 'app-saved-dues',
  imports: [AppBar, ShareButtons],
  template: `
    <app-bar [title]="id() ? 'Saved report' : 'Saved reports'">
      @if (report(); as r) {
        <button type="button" class="round-btn" (click)="csv()" aria-label="Download CSV" title="Download CSV"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 11l5 5 5-5M5 20h14"/></svg></button>
        <button type="button" class="round-btn" (click)="print()" aria-label="Print" title="Print"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 9V4h10v5M7 18H4v-7a2 2 0 012-2h12a2 2 0 012 2v7h-3M7 14h10v6H7z"/></svg></button>
      <app-share [csv]="shareRows" [heading]="'Flat dues as on ' + day(r.asOn)" />
      }
    </app-bar>
    <div class="page">
      @if (error()) { <div class="banner err">{{ error() }}</div> }
      @if (report(); as r) {
        <h3 style="margin:0 0 2px">Flat dues as on {{ day(r.asOn) }}</h3>
        <p class="muted" style="margin:0 0 8px">{{ store.cfg().appTitle }} · {{ r.fy }} · saved by {{ r.savedBy }} on {{ when(r.savedAt) }}</p>
        <div class="row-btns" style="margin-bottom:8px;align-items:center;justify-content:space-between">
          <label style="display:flex;gap:6px;align-items:center"><input type="checkbox" [checked]="pendingOnly()" (change)="pendingOnly.set(!pendingOnly())"> Pending only</label>
          @if (store.perm() === 'admin') { <button type="button" class="btn small danger" (click)="remove(r)">Delete report</button> }
        </div>
        <div class="card"><table class="tbl lined">
          <thead><tr><th>Flat</th><th class="hide-m">Owner</th><th class="num">Billed</th><th class="num">Paid</th><th class="num">Due</th></tr></thead>
          <tbody>
            @for (f of rows(); track f.flatNo) {
              <tr><td><b>{{ f.flatNo }}</b><br><span class="muted only-m" style="display:inline">{{ f.owner || 'no owner name' }}</span></td>
                <td class="hide-m">{{ f.owner || '—' }}</td><td class="num">{{ f0(f.billed) }}</td><td class="num">{{ f0(f.paid) }}</td>
                <td class="num" [class.out]="f.due>0"><b>{{ f.due<0 ? 'Adv ' + f0(-f.due) : f0(f.due) }}</b>@if (f.due>0) { <br><span class="muted">{{ f.monthsDue.toFixed(1) }} mo</span> }</td></tr>
            } @empty { <tr><td colspan="5" class="muted">No pending dues.</td></tr> }
            <tr class="tot"><td>Total</td><td class="hide-m"></td><td class="num">{{ f0(total('billed')) }}</td><td class="num">{{ f0(total('paid')) }}</td><td class="num">{{ f0(total('due')) }}</td></tr>
          </tbody></table>
        </div>
      } @else if (!id()) {
        <div class="list">
          @for (r of list(); track r.id) {
            <div class="item" role="button" tabindex="0" (click)="open(r.id)" (keydown.enter)="open(r.id)">
              <div class="main"><div class="t">As on {{ day(r.asOn) }}</div><div class="s">{{ r.owing }} of {{ r.flats }} flats owe · saved by {{ r.savedBy }} on {{ when(r.savedAt) }}</div></div>
              <b class="out">{{ f0(r.due) }}</b>
            </div>
          } @empty { @if (loaded()) { <div class="empty">No saved reports yet. Use Save report on Reports → Flats Due.</div> } }
        </div>
      }
    </div>
  `,
})
export class SavedDues {
  shareRows = () => this.csv();
  store = inject(Store);
  private api = inject(ApiService);
  private router = inject(Router);
  private params = toSignal(inject(ActivatedRoute).queryParamMap);
  id = computed(() => Number(this.params()?.get('id')) || 0);
  list = signal<DuesReport[]>([]); loaded = signal(false); report = signal<DuesReport | null>(null);
  error = signal(''); pendingOnly = signal(false);
  day = dispDate;
  f0 = (p: number) => money(p).replace(/\.00$/, '');
  when = (iso: string) => new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
  rows = computed(() => (this.report()?.rows ?? []).filter(r => !this.pendingOnly() || r.due > 0));
  total = (k: 'billed' | 'paid' | 'due') => this.rows().reduce((s, r) => s + r[k], 0);

  constructor() {
    inject(ActivatedRoute).queryParamMap.subscribe(q => this.load(Number(q.get('id')) || 0));
  }

  private async load(id: number) {
    this.error.set(''); this.report.set(null); this.loaded.set(false);
    try {
      if (id) this.report.set(await this.api.duesReport(id));
      else { this.list.set(await this.api.duesReports()); this.loaded.set(true); }
    } catch (e) { this.error.set(e instanceof Error ? e.message : 'Could not load'); }
  }

  open(id: number) { this.router.navigate(['/saved-dues'], { queryParams: { id } }); }
  async remove(r: DuesReport) {
    if (!confirm(`Delete the report as on ${dispDate(r.asOn)}?`)) return;
    try { await this.api.deleteDuesReport(r.id); this.router.navigate(['/saved-dues'], { replaceUrl: true }); }
    catch (e) { this.error.set(e instanceof Error ? e.message : 'Could not delete'); }
  }
  print() { window.print(); }
  csv() {
    const f = (p: number) => (p / 100).toFixed(2), r = this.report()!;
    downloadCsv(`flat-dues-as-on-${r.asOn}.csv`, [['Flat', 'Owner', 'Billed', 'Paid', 'Due'],
      ...this.rows().map(x => [x.flatNo, x.owner, f(x.billed), f(x.paid), f(x.due)]), ['Total', '', f(this.total('billed')), f(this.total('paid')), f(this.total('due'))]]);
  }
}
