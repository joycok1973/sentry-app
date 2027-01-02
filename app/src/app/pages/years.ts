import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AppBar } from '../ui';
import { ApiService, FinYear } from '../core/api.service';
import { Store } from '../core/store.service';
import { dispDate } from '../core/utils';

/** The financial years: add one, close it (read only) or reopen it. Admins only. */
@Component({
  selector: 'app-years',
  imports: [AppBar, FormsModule],
  template: `
    <app-bar title="Financial years" [back]="true" />
    <div class="page">
      @if (error()) { <div class="banner err">{{ error() }}</div> }
      @if (msg()) { <div class="banner ok">{{ msg() }}</div> }
      <div class="list">
        @for (y of store.years(); track y.fy) {
          <div class="item" style="cursor:default">
            <div class="main">
              <div class="t">{{ y.fy }} @if (y.fy===store.fyLabel()) { <span class="muted">· open on screen</span> }</div>
              <div class="s">{{ date(y.start) }} to {{ date(y.end) }} · {{ y.status === 'closed' ? 'Closed by ' + y.closedBy : 'Open' }}</div>
            </div>
            <button class="btn small ghost" [disabled]="busy()" (click)="toggle(y)">{{ y.status === 'closed' ? 'Reopen' : 'Close' }}</button>
          </div>
        }
      </div>
      <div class="card">
        <h3>Add a year</h3>
        <select class="in" [ngModel]="pick()" (ngModelChange)="chosen.set($event)">
          @for (f of missing(); track f) { <option [value]="f">{{ f }}</option> }
        </select>
        @if (hasPrevious()) {
          <label style="display:flex;gap:6px;align-items:center;margin-top:10px">
            <input type="checkbox" role="switch" [ngModel]="carry()" (ngModelChange)="carry.set($event)"> Carry forward balances from the previous year and open it
          </label>
        }
        <button class="btn block" style="margin-top:10px" [disabled]="busy() || !pick()" (click)="add()">Add year</button>
      </div>
    </div>
  `,
})
export class YearsPage {
  store = inject(Store);
  private api = inject(ApiService);
  date = dispDate;
  busy = signal(false); error = signal(''); msg = signal(''); chosen = signal(''); carry = signal(true);

  /** Recent years not yet added, and next year. */
  missing = computed(() => {
    const cur = +this.store.currentYear().slice(0, 4), have = new Set(this.store.years().map(y => y.fy));
    return [1, 0, -1, -2, -3, -4, -5].map(d => label(cur + d)).filter(f => !have.has(f));
  });
  pick = computed(() => {
    const m = this.missing(), cur = this.store.currentYear();
    return m.includes(this.chosen()) ? this.chosen() : m.includes(cur) ? cur : m[0] ?? '';
  });
  hasPrevious = computed(() => !!this.pick() && this.store.years().some(y => y.fy === label(+this.pick().slice(0, 4) - 1)));

  private async run(work: () => Promise<void>) {
    this.error.set(''); this.msg.set(''); this.busy.set(true);
    try { await work(); }
    catch (e) { this.error.set(e instanceof Error ? e.message : 'Failed'); }
    finally { this.busy.set(false); }
  }

  add() {
    const fy = this.pick(), carry = this.carry() && this.hasPrevious();
    return this.run(async () => {
      await this.api.addYear(fy);
      await this.store.loadYears();
      if (!carry) { this.msg.set(`${fy} added.`); return; }
      await this.store.loadYear(fy);
      const n = await this.store.carryForward();
      if (!await this.store.settled()) return;
      this.msg.set(`${fy} added and opened with ${n} balances carried forward.`);
    });
  }

  toggle(y: FinYear) {
    const closing = y.status === 'open';
    if (!confirm(closing ? `Close ${y.fy}? Nobody can change it until an admin reopens it.` : `Reopen ${y.fy} for changes?`)) return;
    return this.run(async () => {
      await this.store.flush();
      await this.api.setYearStatus(y.fy, closing ? 'closed' : 'open');
      await this.store.loadYears();
      this.msg.set(`${y.fy} ${closing ? 'closed' : 'reopened'}.`);
    });
  }
}

const label = (start: number) => `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
