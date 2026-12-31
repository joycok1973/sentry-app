import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AppBar, Sheet } from '../ui';
import { Store } from '../core/store.service';
import { Fd } from '../core/models';
import { dispDate, money, rupeesToPaise, todayIso, downloadCsv } from '../core/utils';
import { ShareButtons } from '../core/share-buttons';

@Component({
  selector: 'app-fds',
  imports: [AppBar, Sheet, FormsModule, ShareButtons],
  template: `
    <app-bar title="Fixed deposits" [back]="true">
      <button type="button" class="round-btn" (click)="csv()" aria-label="Download CSV" title="Download CSV"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 11l5 5 5-5M5 20h14"/></svg></button>
      <app-share [csv]="shareRows" [heading]="'Fixed deposits'" />
      @if (store.canEdit()) { <button class="round-btn" (click)="open()" aria-label="Add"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></button> }
    </app-bar>
    <div class="page">
      <div class="stat" style="margin-bottom:12px"><div class="k">Total FD balance (books)</div><div class="v">₹{{ fmt(total()) }}</div></div>
      <p class="muted">Tag the bank debit that opens or renews an FD to its ledger (Assets → FD), and interest credits to "Interest on Fixed Deposits".</p>
      <div class="list only-m">
        @for (f of fds(); track f.id) {
          <div class="item" style="cursor:default">
            <div class="main"><div class="t">{{ f.bank }} · {{ f.fdNo }}</div>
              <div class="s">{{ f.rate }}% · {{ dd(f.startDate) }} → {{ dd(f.maturityDate) }} · {{ f.status }}</div></div>
            <div class="amt">₹{{ fmt(bal(f.ledgerId)) }}</div>
          </div>
        } @empty { <div class="empty">No fixed deposits yet.</div> }
      </div>
    </div>
    @if (fds().length) {
      <div class="only-d page" style="padding-top:0;overflow-x:auto">
        <table class="tbl">
          <thead><tr><th>Bank</th><th>FD no.</th><th>Start</th><th>Maturity</th><th class="num">Rate</th><th>Status</th><th class="num">Balance</th></tr></thead>
          <tbody>
            @for (f of fds(); track f.id) {
              <tr><td>{{ f.bank }}</td><td>{{ f.fdNo }}</td><td>{{ dd(f.startDate) }}</td><td>{{ dd(f.maturityDate) }}</td><td class="num">{{ f.rate }}%</td><td>{{ f.status }}</td><td class="num">{{ fmt(bal(f.ledgerId)) }}</td></tr>
            }
          </tbody>
        </table>
      </div>
    }
    @if (form()) {
      <app-sheet (closed)="form.set(false)">
        <h2 style="font-size:17px;margin-bottom:12px">Add fixed deposit</h2>
        <label class="f">Bank<input [ngModel]="bank()" (ngModelChange)="bank.set($event)"></label>
        <label class="f">FD number<input [ngModel]="no()" (ngModelChange)="no.set($event)"></label>
        <label class="f">Principal (₹)<input type="number" inputmode="decimal" [ngModel]="amt()" (ngModelChange)="amt.set($event)"></label>
        <label class="f">Interest rate (% p.a.)<input type="number" inputmode="decimal" [ngModel]="rate()" (ngModelChange)="rate.set($event)"></label>
        <label class="f">Start date<input type="date" [ngModel]="start()" (ngModelChange)="start.set($event)"></label>
        <label class="f">Maturity date<input type="date" [ngModel]="mat()" (ngModelChange)="mat.set($event)"></label>
        <button class="btn block" [disabled]="!bank().trim() || !no().trim()" (click)="save()">Save</button>
        <p class="muted">A ledger for this FD is created. Set its opening balance in <b>Opening balances</b> if it began before this year.</p>
      </app-sheet>
    }
  `,
})
export class Fds {
  shareRows = () => this.csv();
  store = inject(Store);
  fmt = money; dd = dispDate;
  form = signal(false);
  bank = signal(''); no = signal(''); amt = signal<number | null>(null); rate = signal<number | null>(null); start = signal(todayIso()); mat = signal(todayIso());
  fds = computed(() => this.store.master()!.fds.filter(f => !f.deleted));
  bal = (id: string) => this.store.lines().filter(l => l.ledgerId === id).reduce((s, l) => s + l.dr - l.cr, 0);
  total = computed(() => this.fds().reduce((s, f) => s + this.bal(f.ledgerId), 0));
  open() { this.bank.set(''); this.no.set(''); this.amt.set(null); this.rate.set(null); this.form.set(true); }
  save() {
    const code = this.store.newLedgerCode('FD');
    const fd: Fd = {
      id: code, bank: this.bank().trim(), fdNo: this.no().trim(), principal: rupeesToPaise(this.amt() ?? 0), rate: this.rate() ?? 0,
      startDate: this.start(), maturityDate: this.mat(), status: 'active', ledgerId: code, rev: 0, updatedAt: '', updatedBy: '',
    };
    this.store.editMaster('Add FD ' + fd.fdNo, m => {
      this.store.upsert(m.ledgers, { id: code, code, name: `FD - ${fd.bank} ${fd.fdNo}`, type: 'asset', group: 'Fixed Deposits', active: true, rev: 0, updatedAt: '', updatedBy: '' });
      this.store.upsert(m.fds, fd);
    });
    this.form.set(false);
  }
  private rs = (p: number) => (p / 100).toFixed(2);
  csv() {
    downloadCsv('fixed-deposits.csv', [['Bank', 'FD number', 'Start', 'Maturity', 'Rate %', 'Status', 'Balance'],
      ...this.fds().map(f => [f.bank, f.fdNo, f.startDate, f.maturityDate, f.rate, f.status, this.rs(this.bal(f.ledgerId))]),
      ['', 'Total', '', '', '', '', this.rs(this.total())]]);
  }
}
