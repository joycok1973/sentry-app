import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AppBar, Sheet } from '../ui';
import { Store } from '../core/store.service';
import { Fd } from '../core/models';
import { dispDate, money, paiseToRupees, rupeesToPaise, todayIso, downloadCsv, asOnText } from '../core/utils';
import { ShareButtons } from '../core/share-buttons';

/** What a deposit comes to at maturity, compounded quarterly as banks usually do. Paise; 0 when it cannot be told. */
function estimate(principal: number, rate: number, from: string, to: string) {
  const years = (Date.parse(to) - Date.parse(from)) / (365 * 86400000);
  return principal > 0 && rate > 0 && years > 0 ? Math.round(principal * (1 + rate / 400) ** (4 * years)) : 0;
}

/** The same for a recurring deposit: each monthly instalment grows from the month it is paid. */
function estimateRd(instalment: number, rate: number, from: string, to: string) {
  const a = new Date(from), b = new Date(to), months = (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth();
  if (!(instalment > 0 && rate > 0 && months > 0)) return 0;
  let total = 0;
  for (let m = 1; m <= months; m++) total += instalment * (1 + rate / 400) ** (m / 3);
  return Math.round(total);
}

const short = (f: Pick<Fd, 'kind'>) => f.kind === 'rd' ? 'RD' : 'FD';

@Component({
  selector: 'app-fds',
  imports: [AppBar, Sheet, FormsModule, ShareButtons],
  template: `
    <app-bar title="Deposits" [back]="true">
      <button type="button" class="round-btn" (click)="csv()" aria-label="Download CSV" title="Download CSV"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 11l5 5 5-5M5 20h14"/></svg></button>
      <app-share [csv]="shareRows" [heading]="'Deposits'" [period]="asOn()" />
      @if (store.canEdit()) { <button class="round-btn" (click)="open()" aria-label="Add"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></button> }
    </app-bar>
    <div class="page">
      <div class="stat" style="margin-bottom:12px"><div class="k">Total deposit balance (books)</div><div class="v">₹{{ fmt(total()) }}</div></div>
      <p class="muted">Tag the bank debit that opens or renews a deposit, and each RD instalment, to that deposit's account under Assets. Tag interest credits to your interest income head.</p>
      <div class="list only-m">
        @for (f of fds(); track f.id) {
          <div class="item" [style.cursor]="store.canEdit() ? 'pointer' : 'default'" [style.opacity]="f.status === 'closed' ? 0.55 : 1" (click)="edit(f)">
            <div class="main"><div class="t">{{ f.bank }} · {{ f.fdNo }} <span class="chip" style="margin-left:6px">{{ tag(f) }}</span></div>
              @if (f.kind === 'rd' && f.instalment) { <div class="s">₹{{ fmt(f.instalment) }} a month · paid in ₹{{ fmt(bal(f.ledgerId)) }}</div> }
              <div class="s">{{ f.rate }}% · {{ dd(f.startDate) }} → {{ dd(f.maturityDate) }} · {{ f.status }}</div>
              @if (maturity(f)) { <div class="s">On maturity {{ maturityText(f) }}</div> }</div>
            <div class="amt">₹{{ fmt(bal(f.ledgerId)) }}</div>
          </div>
        } @empty { <div class="empty">No deposits yet.</div> }
      </div>
    </div>
    @if (fds().length) {
      <div class="only-d page" style="padding-top:0;overflow-x:auto">
        <table class="tbl">
          <thead><tr><th>Bank</th><th>Type</th><th>Number</th><th>Start</th><th>Maturity</th><th class="num">Rate</th><th class="num">Maturity amount</th><th class="num">Principal / monthly</th><th>Status</th><th class="num">Balance</th></tr></thead>
          <tbody>
            @for (f of fds(); track f.id) {
              <tr [class.click]="store.canEdit()" [style.opacity]="f.status === 'closed' ? 0.55 : 1" (click)="edit(f)"><td>{{ f.bank }}</td><td>{{ tag(f) }}</td><td>{{ f.fdNo }}</td><td>{{ dd(f.startDate) }}</td><td>{{ dd(f.maturityDate) }}</td><td class="num">{{ f.rate }}%</td><td class="num">{{ maturityText(f) }}</td><td class="num">{{ put(f) ? fmt(put(f)) : '' }}</td><td>{{ f.status }}</td><td class="num">{{ fmt(bal(f.ledgerId)) }}</td></tr>
            }
          </tbody>
        </table>
        <p class="muted">≈ is an estimate, with interest compounded every quarter. Enter the bank's figure to replace it.</p>
      </div>
    }
    @if (form()) {
      <app-sheet (closed)="form.set(false)">
        <h2 style="font-size:17px;margin-bottom:12px">{{ editing() ? 'Edit' : 'Add' }} deposit</h2>
        <label class="f">Deposit type
          <select (change)="rd.set($any($event.target).value === 'rd')" [disabled]="!!editing()">
            <option value="fd" [selected]="!rd()">Fixed deposit</option>
            <option value="rd" [selected]="rd()">Recurring deposit</option>
          </select></label>
        <label class="f">Bank<input [ngModel]="bank()" (ngModelChange)="bank.set($event)"></label>
        <label class="f">{{ rd() ? 'RD' : 'FD' }} number<input [ngModel]="no()" (ngModelChange)="no.set($event)"></label>
        <label class="f">{{ rd() ? 'Monthly instalment (₹)' : 'Principal (₹)' }}<input type="number" inputmode="decimal" [ngModel]="amt()" (ngModelChange)="amt.set($event)"></label>
        <label class="f">Interest rate (% p.a.)<input type="number" inputmode="decimal" [ngModel]="rate()" (ngModelChange)="rate.set($event)"></label>
        <label class="f">Maturity amount (₹), as given by the bank<input type="number" inputmode="decimal" [ngModel]="matAmt()" (ngModelChange)="matAmt.set($event)" [placeholder]="hint()"></label>
        <label class="f">Start date<input type="date" [ngModel]="start()" (ngModelChange)="start.set($event)"></label>
        <label class="f">Maturity date<input type="date" [ngModel]="mat()" (ngModelChange)="mat.set($event)"></label>
        @if (editing()) {
          <label class="f">Status
            <select (change)="status.set($any($event.target).value)">
              <option value="active" [selected]="status() === 'active'">Active</option>
              <option value="closed" [selected]="status() === 'closed'">Closed (matured or broken)</option>
            </select></label>
        }
        <div class="row-btns">
          <button class="btn" style="flex:1" [disabled]="!bank().trim() || !no().trim()" (click)="save()">Save</button>
          @if (editing()) { <button class="btn danger" (click)="del()">Delete</button> }
        </div>
        @if (!editing()) { <p class="muted">An account for this deposit is created. Set its opening balance in <b>Opening balance</b> if it began before this year.</p> }
      </app-sheet>
    }
  `,
})
export class Fds {
  asOn() { return asOnText(this.store.lastDay()); }
  shareRows = () => this.csv();
  store = inject(Store);
  fmt = money; dd = dispDate;
  form = signal(false);
  bank = signal(''); no = signal(''); amt = signal<number | null>(null); rate = signal<number | null>(null); start = signal(todayIso()); mat = signal(todayIso());
  matAmt = signal<number | null>(null);
  /** The FD being changed; null while adding one. */
  editing = signal<Fd | null>(null);
  status = signal<Fd['status']>('active');
  rd = signal(false);
  tag = short;
  /** What is put in: the principal of a fixed deposit, the monthly instalment of a recurring one. */
  put(f: Fd) { return f.kind === 'rd' ? f.instalment ?? 0 : f.principal; }
  private worked(rd: boolean, amount: number, rate: number, from: string, to: string) { return (rd ? estimateRd : estimate)(amount, rate, from, to); }
  maturity(f: Fd) { return f.maturityAmount || this.worked(f.kind === 'rd', this.put(f), f.rate, f.startDate, f.maturityDate); }
  maturityText(f: Fd) { const v = this.maturity(f); return v ? (f.maturityAmount ? '' : '≈ ') + '₹' + money(v) : ''; }
  hint() {
    const v = this.worked(this.rd(), rupeesToPaise(this.amt() ?? 0), this.rate() ?? 0, this.start(), this.mat());
    return v ? 'about ' + money(v) : '';
  }
  fds = computed(() => this.store.master()!.fds.filter(f => !f.deleted).sort((a, b) => +(a.status === 'closed') - +(b.status === 'closed')));
  bal = (id: string) => this.store.lines().filter(l => l.ledgerId === id).reduce((s, l) => s + l.dr - l.cr, 0);
  total = computed(() => this.fds().reduce((s, f) => s + this.bal(f.ledgerId), 0));
  open() {
    this.editing.set(null); this.rd.set(false); this.status.set('active'); this.bank.set(''); this.no.set(''); this.amt.set(null); this.rate.set(null); this.matAmt.set(null);
    this.start.set(todayIso()); this.mat.set(todayIso()); this.form.set(true);
  }
  edit(f: Fd) {
    if (!this.store.canEdit()) return;
    this.editing.set(f); this.rd.set(f.kind === 'rd'); this.status.set(f.status); this.bank.set(f.bank); this.no.set(f.fdNo); this.amt.set(this.put(f) ? paiseToRupees(this.put(f)) : null); this.rate.set(f.rate || null);
    this.matAmt.set(f.maturityAmount ? paiseToRupees(f.maturityAmount) : null); this.start.set(f.startDate); this.mat.set(f.maturityDate); this.form.set(true);
  }
  save() {
    const old = this.editing(), rd = this.rd(), tag = rd ? 'RD' : 'FD', amount = rupeesToPaise(this.amt() ?? 0);
    const code = old?.ledgerId ?? this.store.newLedgerCode(tag);
    const fd: Fd = {
      ...(old ?? { id: code, status: 'active' as const, ledgerId: code, rev: 0, updatedAt: '', updatedBy: '' }),
      bank: this.bank().trim(), fdNo: this.no().trim(), kind: rd ? 'rd' : undefined, principal: rd ? 0 : amount, instalment: rd ? amount : undefined, rate: this.rate() ?? 0,
      status: this.status(), startDate: this.start(), maturityDate: this.mat(), maturityAmount: rupeesToPaise(this.matAmt() ?? 0) || undefined,
    };
    const name = `${tag} - ${fd.bank} ${fd.fdNo}`;
    this.store.editMaster(`${old ? 'Edit' : 'Add'} ${tag} ${fd.fdNo}`, m => {
      const ledger = m.ledgers.find(l => l.id === code);
      // an account renamed by hand keeps its name
      if (!old) this.store.upsert(m.ledgers, { id: code, code, name, type: 'asset', group: rd ? 'Recurring Deposits' : 'Fixed Deposits', active: true, rev: 0, updatedAt: '', updatedBy: '' });
      else if (ledger && ledger.name === `${tag} - ${old.bank} ${old.fdNo}` && ledger.name !== name) this.store.upsert(m.ledgers, { ...ledger, name });
      this.store.upsert(m.fds, fd);
    });
    this.form.set(false);
  }
  /** Whether every year has been read, so a deposit can be seen to be unused. */
  private read = signal(false);
  constructor() { this.store.loadVendorPayments().then(() => this.read.set(true)).catch(() => {}); }
  del() {
    const f = this.editing()!, name = `${short(f)} ${f.bank} ${f.fdNo}`;
    if (!this.read()) { alert('Earlier years are not read yet. Try again in a moment.'); return; }
    if (this.store.accountUsed(f.ledgerId)) { alert(`${name} has entries or an opening balance. Remove those first, or mark it Closed.`); return; }
    if (!confirm(`Delete ${name}? Its account is removed too.`)) return;
    this.store.removeDeposit(f);
    this.form.set(false);
  }
  private rs = (p: number) => (p / 100).toFixed(2);
  csv() {
    downloadCsv('deposits.csv', [['Bank', 'Type', 'Number', 'Start', 'Maturity', 'Rate %', 'Maturity amount', 'Estimated', 'Principal', 'Monthly instalment', 'Status', 'Balance (+Dr / -Cr)'],
      ...this.fds().map(f => [f.bank, short(f), f.fdNo, f.startDate, f.maturityDate, f.rate, this.maturity(f) ? this.rs(this.maturity(f)) : '', this.maturity(f) && !f.maturityAmount ? 'Yes' : '', f.kind === 'rd' ? '' : this.rs(f.principal), f.kind === 'rd' ? this.rs(this.put(f)) : '', f.status, this.rs(this.bal(f.ledgerId))]),
      ['', 'Total', '', '', '', '', '', '', '', '', '', this.rs(this.total())]]);
  }
}
