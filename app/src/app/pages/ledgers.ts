import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AppBar, Sheet } from '../ui';
import { Store } from '../core/store.service';
import { Ledger, LedgerType } from '../core/models';
import { downloadCsv } from '../core/utils';

const TYPES: { v: LedgerType; l: string }[] = [
  { v: 'income', l: 'Income' }, { v: 'expense', l: 'Expense' }, { v: 'asset', l: 'Asset' }, { v: 'liability', l: 'Liability' }, { v: 'fund', l: 'Fund' },
];
import { ShareButtons } from '../core/share-buttons';

@Component({
  selector: 'app-ledgers',
  imports: [AppBar, Sheet, FormsModule, ShareButtons],
  template: `
    <app-bar title="Account heads" [back]="true">
      <button type="button" class="round-btn" (click)="csv()" aria-label="Download CSV" title="Download CSV"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 11l5 5 5-5M5 20h14"/></svg></button>
      <app-share [csv]="shareRows" [heading]="'Account heads'" />
      @if (store.canEdit()) { <button class="round-btn" (click)="edit(null)" aria-label="Add"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></button> }
    </app-bar>
    <div class="page">
      @for (g of grouped(); track g.type) {
        <div class="card" style="padding:0;overflow:hidden">
          <button type="button" (click)="toggle(g.type)" [attr.aria-expanded]="!closed().has(g.type)"
            style="display:flex;width:100%;align-items:center;justify-content:space-between;background:none;border:0;padding:12px 14px;cursor:pointer;color:inherit;font:inherit;text-align:left">
            <h3 style="margin:0">{{ g.label }} <span style="font-weight:400">({{ g.items.length }})</span></h3>
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path [attr.d]="closed().has(g.type) ? 'M9 6l6 6-6 6' : 'M6 9l6 6 6-6'"/></svg>
          </button>
          @for (l of closed().has(g.type) ? [] : g.items; track l.id) {
            <div class="item" [style.cursor]="store.canEdit() ? 'pointer' : 'default'" (click)="edit(l)">
              <div class="main"><div class="t">{{ l.name }}</div><div class="s">{{ l.group }}@if (l.isFlatLedger) { · per-flat }@if (l.party) { · {{ l.party }} }@if (l.shows && (l.type === 'income' || l.type === 'expense')) { · party allowed }</div></div>
              @if (!l.active) { <span class="chip warn">inactive</span> }
            </div>
          }
        </div>
      }
    </div>
    @if (form(); as f) {
      <app-sheet (closed)="form.set(null)">
        <h2 style="font-size:17px;margin-bottom:12px">{{ f.id ? 'Edit' : 'New' }} account head</h2>
        <label class="f">Name<input [ngModel]="name()" (ngModelChange)="name.set($event)"></label>
        <label class="f">Type
          <select [ngModel]="type()" (ngModelChange)="type.set($event)" [disabled]="!!f.id && !!system()">
            @for (t of types; track t.v) { <option [value]="t.v">{{ t.l }}</option> }
          </select></label>
        <label class="f">Group (used for report sections)<input [ngModel]="group()" (ngModelChange)="group.set($event)"></label>
        @if (!system() && (type() === 'asset' || type() === 'liability')) {
          <label style="display:flex;gap:10px;align-items:center;margin-bottom:12px;cursor:pointer"><input type="checkbox" role="switch" [ngModel]="party()" (ngModelChange)="party.set($event)">
            {{ type() === 'asset' ? 'Receivable account (kept party by party)' : 'Payable account (kept party by party)' }}</label>
        }
        @if (directType()) {
          <label style="display:flex;gap:10px;align-items:center;margin-bottom:12px;cursor:pointer"><input type="checkbox" role="switch" [ngModel]="party()" (ngModelChange)="party.set($event)">
            Allow a party on entries (optional, no balance kept)</label>
        }
        @if (flatAccount()) {
          <label class="f">Parties to show<select disabled><option>Flats only (monthly maintenance)</option></select></label>
        } @else if (party()) {
          <label class="f">Parties to show
            <select (change)="shows.set($any($event.target).value)">
              <option value="" [selected]="!shows()">All parties</option>
              <option value="type:receivable" [selected]="shows() === 'type:receivable'">Receivable parties</option>
              <option value="type:payable" [selected]="shows() === 'type:payable'">Payable parties</option>
              @for (t of store.subTypes(); track t) { <option [value]="'sub:' + t" [selected]="shows() === 'sub:' + t">{{ t }} only</option> }
            </select></label>
        }
        @if (f.id) { <label style="display:flex;gap:10px;align-items:center;margin-bottom:12px;cursor:pointer"><input type="checkbox" role="switch" [ngModel]="active()" (ngModelChange)="active.set($event)" [disabled]="!!system()"> Active</label> }
        <button class="btn block" [disabled]="!name().trim()" (click)="save()">Save</button>
      </app-sheet>
    }
  `,
})
export class Ledgers {
  shareRows = () => this.csv();
  store = inject(Store);
  types = TYPES;
  form = signal<Ledger | { id: '' } | null>(null);
  name = signal(''); type = signal<LedgerType>('expense'); group = signal('Expenses'); active = signal(true); system = signal(false); party = signal(false); shows = signal(''); flatAccount = signal(false);

  grouped = computed(() => TYPES.map(t => ({
    type: t.v, label: t.l, items: this.store.master()!.ledgers.filter(l => !l.deleted && l.type === t.v && l.id !== 'SUSPENSE'),
  })).filter(g => g.items.length));

  /** Groups that are folded away: all but the first to begin with. */
  closed = signal(new Set<LedgerType>(TYPES.slice(1).map(t => t.v)));
  toggle(type: LedgerType) {
    this.closed.update(s => { const next = new Set(s); if (!next.delete(type)) next.add(type); return next; });
  }

  directType() { return !this.flatAccount() && (this.type() === 'income' || this.type() === 'expense'); }
  edit(l: Ledger | null) {
    if (!this.store.canEdit()) return;
    this.form.set(l ?? { id: '' });
    this.name.set(l?.name ?? ''); this.type.set(l?.type ?? 'expense'); this.group.set(l?.group ?? 'Expenses'); this.active.set(l?.active ?? true); this.system.set(!!(l?.system || l?.isBank)); this.party.set(!!l?.party || (!!l?.shows && (l.type === 'income' || l.type === 'expense')));
    this.shows.set(l?.shows === 'all' ? '' : l?.shows ?? ''); this.flatAccount.set(!!l?.isFlatLedger);
  }
  save() {
    const cur = this.form() as Ledger;
    const old = cur.id ? this.store.master()!.ledgers.find(x => x.id === cur.id) : undefined;
    const code = old?.code ?? this.store.newLedgerCode('L');
    this.store.saveLedger({
      ...(old ?? { id: code, code, rev: 0, updatedAt: '', updatedBy: '' }),
      name: this.name().trim(), type: this.type(), group: this.group().trim() || 'Other', active: this.active(),
      party: !this.party() ? undefined : this.type() === 'asset' ? 'receivable' : this.type() === 'liability' ? 'payable' : undefined,
      shows: !this.party() ? undefined : this.directType() ? this.shows() || 'all' : this.type() === 'asset' || this.type() === 'liability' ? this.shows() || undefined : undefined,
    } as Ledger);
    this.form.set(null);
  }
  csv() {
    downloadCsv('account-heads.csv', [['Name', 'Type', 'Group', 'Per flat', 'Active'],
      ...this.grouped().flatMap(g => g.items.map(l => [l.name, g.label, l.group, l.isFlatLedger ? 'Yes' : '', l.active ? 'Yes' : 'No']))]);
  }
}
