import { Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AppBar } from '../ui';
import { Store } from '../core/store.service';
import { buildStatement, payments } from '../core/statement';
import { Matches } from '../core/matches.service';
import { applyStatus } from '../core/reconcile';
import { FlatStatement, flatStatementCsv, flatStatementTitle, StatementTab } from './flat-statement';
import { money, periodText } from '../core/utils';
import { ShareButtons } from '../core/share-buttons';

@Component({
  selector: 'app-flat-detail',
  imports: [AppBar, RouterLink, ShareButtons, FlatStatement],
  template: `
    <app-bar [title]="label()" [back]="true">
      <button type="button" class="round-btn" (click)="csv()" aria-label="Download CSV" title="Download CSV"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 11l5 5 5-5M5 20h14"/></svg></button>
      <app-share [csv]="shareRows" [heading]="title()" [period]="period()" />
    </app-bar>
    <div class="page">
      <!-- an owner of several flats can be given one statement for all of them -->
      <div class="row-btns" style="flex-wrap:wrap;align-items:center;margin-bottom:12px">
        @for (f of extra(); track f) { <button type="button" class="btn small ghost" (click)="drop(f)" [attr.aria-label]="'Remove flat ' + f">{{ f }} ✕</button> }
        @if (adding()) {
          <select class="in" aria-label="Add another flat" (change)="add($any($event.target).value)">
            <option value="">Choose the flat to add…</option>
            @for (f of others(); track f.flatNo) { <option [value]="f.flatNo">{{ f.flatNo }} {{ f.ownerName }}</option> }
          </select>
        } @else { <button type="button" class="btn small ghost" (click)="adding.set(true)">+ Add flat</button> }
      </div>
      <div class="row-btns" style="margin-bottom:12px">
        @if (store.canEdit() && !extra().length) { <a class="btn small ghost" routerLink="/opening" [queryParams]="{ account: 'MAINT_RECV', party: 'f:' + no }">Opening balance</a> }
        <a class="btn small ghost" [routerLink]="['/reports']" [queryParams]="{ tab: 'ledger', ledger: 'MAINT_RECV', flat: no }">Custom period</a>
      </div>
      <app-flat-statement [st]="st()" [paid]="paid()" [flats]="flats()" [year]="store.fyLabel()" [owner]="flat()?.ownerName ?? ''"
        [readonly]="true" [(tab)]="tab" />
    </div>

  `,
})
export class FlatDetail {
  shareRows = () => this.csv();
  store = inject(Store);
  no = inject(ActivatedRoute).snapshot.paramMap.get('no')!;
  flat = computed(() => this.store.master()!.flats.find(f => f.flatNo === this.no && !f.deleted));
  tab = signal<StatementTab>('statement');
  paid = computed(() => payments(this.store.lines(), this.flats(), this.store.range().from, this.store.range().to));
  extra = signal<string[]>([]); adding = signal(false);
  flats = computed(() => [this.no, ...this.extra()]);
  label = computed(() => (this.extra().length ? 'Flats ' : 'Flat ') + this.flats().join(', '));
  /** The flats not yet on the statement, those of the same owner name first. */
  others = computed(() => {
    const owner = (this.flat()?.ownerName ?? '').trim().toLowerCase();
    const same = (n?: string) => !!owner && (n ?? '').trim().toLowerCase() === owner;
    return this.store.master()!.flats.filter(f => !f.deleted && !this.flats().includes(f.flatNo))
      .sort((a, b) => +same(b.ownerName) - +same(a.ownerName) || a.flatNo.localeCompare(b.flatNo, undefined, { numeric: true }));
  });
  add(flat: string) { if (flat) this.extra.update(f => [...f, flat]); this.adding.set(false); }
  drop(flat: string) { this.extra.update(f => f.filter(x => x !== flat)); }

  matches = inject(Matches);
  private plain = computed(() => buildStatement(this.store.lines(), 'MAINT_RECV', '0000-01-01', this.store.range().to, this.flats()));
  st = computed(() => applyStatus(this.plain(), this.store.lines(), this.flats(), this.store.range().to, this.matches.all(), money));
  constructor() { this.matches.load(); }

  period() {
    const first = this.st().rows[0]?.date, start = this.store.range().from;
    return periodText(first && first < start ? first : start, this.store.lastDay());
  }
  title = () => flatStatementTitle(this.flats(), this.tab());
  csv() { flatStatementCsv(this.tab(), this.flats(), this.store.fyLabel(), this.st(), this.paid()); }
}
