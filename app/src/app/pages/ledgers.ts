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
    <div class="page"><div class="cols2w">
      @for (g of grouped(); track g.type) {
        <div class="card" style="padding:0;overflow:hidden">
          <h3 style="padding:12px 14px 4px">{{ g.label }}</h3>
          @for (l of g.items; track l.id) {
            <div class="item" (click)="edit(l)">
              <div class="main"><div class="t">{{ l.name }}</div><div class="s">{{ l.group }}@if (l.isFlatLedger) { · per-flat }</div></div>
              @if (!l.active) { <span class="chip warn">inactive</span> }
            </div>
          }
        </div>
      }
    </div></div>
    @if (form(); as f) {
      <app-sheet (closed)="form.set(null)">
        <h2 style="font-size:17px;margin-bottom:12px">{{ f.id ? 'Edit' : 'New' }} account head</h2>
        <label class="f">Name<input [ngModel]="name()" (ngModelChange)="name.set($event)"></label>
        <label class="f">Type
          <select [ngModel]="type()" (ngModelChange)="type.set($event)" [disabled]="!!f.id && !!system()">
            @for (t of types; track t.v) { <option [value]="t.v">{{ t.l }}</option> }
          </select></label>
        <label class="f">Group (used for report sections)<input [ngModel]="group()" (ngModelChange)="group.set($event)"></label>
        @if (f.id) { <label style="display:flex;gap:8px;margin-bottom:12px"><input type="checkbox" [ngModel]="active()" (ngModelChange)="active.set($event)" [disabled]="!!system()"> Active</label> }
        <button class="btn block" [disabled]="!name().trim() || !store.canEdit()" (click)="save()">Save</button>
      </app-sheet>
    }
  `,
})
export class Ledgers {
  shareRows = () => this.csv();
  store = inject(Store);
  types = TYPES;
  form = signal<Ledger | { id: '' } | null>(null);
  name = signal(''); type = signal<LedgerType>('expense'); group = signal('Expenses'); active = signal(true); system = signal(false);

  grouped = computed(() => TYPES.map(t => ({
    type: t.v, label: t.l, items: this.store.master()!.ledgers.filter(l => !l.deleted && l.type === t.v && !l.isBank && l.id !== 'SUSPENSE'),
  })).filter(g => g.items.length));

  edit(l: Ledger | null) {
    this.form.set(l ?? { id: '' });
    this.name.set(l?.name ?? ''); this.type.set(l?.type ?? 'expense'); this.group.set(l?.group ?? 'Expenses'); this.active.set(l?.active ?? true); this.system.set(!!l?.system);
  }
  save() {
    const cur = this.form() as Ledger;
    const old = cur.id ? this.store.master()!.ledgers.find(x => x.id === cur.id) : undefined;
    const code = old?.code ?? this.store.newLedgerCode('L');
    this.store.saveLedger({
      ...(old ?? { id: code, code, rev: 0, updatedAt: '', updatedBy: '' }),
      name: this.name().trim(), type: this.type(), group: this.group().trim() || 'Other', active: this.active(),
    } as Ledger);
    this.form.set(null);
  }
  csv() {
    downloadCsv('account-heads.csv', [['Name', 'Type', 'Group', 'Per flat', 'Active'],
      ...this.grouped().flatMap(g => g.items.map(l => [l.name, g.label, l.group, l.isFlatLedger ? 'Yes' : '', l.active ? 'Yes' : 'No']))]);
  }
}
