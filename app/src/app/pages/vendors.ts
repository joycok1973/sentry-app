import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { AppBar, Sheet } from '../ui';
import { Store } from '../core/store.service';
import { ContactRole, Flat, Side, Vendor, VendorContact } from '../core/models';
import { balance, flatContacts, partyKey, PartyLine, posted, subTypeOf, typeOf } from '../core/parties';
import { dispDate, downloadCsv, money, paiseToRupees, rupeesToPaise, todayIso, uuid, periodText, asOnText } from '../core/utils';
import { ShareButtons } from '../core/share-buttons';

const DETAILS = [
  { key: 'address', label: 'Address', type: 'text', max: 1000 },
  { key: 'gstin', label: 'GSTIN', type: 'text', max: 20 },
  { key: 'notes', label: 'Notes', type: 'text', max: 2000 },
] as const;
type DetailKey = typeof DETAILS[number]['key'];

interface Line extends PartyLine { balance: number; }
interface Row { id: string; name: string; type: string; sub: string; rec: Partial<Record<DetailKey, string>>; person: string; contact: string; flat?: Flat; }

const TYPES: { v: Side; l: string }[] = [{ v: 'receivable', l: 'Receivable' }, { v: 'payable', l: 'Payable' }];
const ROLES: { v: ContactRole; l: string }[] = [{ v: 'owner', l: 'Owner' }, { v: 'tenant', l: 'Tenant' }, { v: 'other', l: 'Other' }];

/**
 * /vendors is the party master, where everyone we receive from or pay, flats included, is added and edited. /vendor-statements shows the money: what is to pay or
 * to receive party by party and, with ?id=, one party's statement. MMC is on the Flats Due report, not here.
 */
@Component({
  selector: 'app-vendors',
  imports: [AppBar, Sheet, FormsModule, ShareButtons],
  template: `
    <app-bar [title]="statements ? (key() ? store.partyName(key()) : 'Party statements') : 'Parties'" [back]="true">
      @if (!statements) { <button type="button" class="round-btn" (click)="csv()" aria-label="Download CSV" title="Download CSV"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 11l5 5 5-5M5 20h14"/></svg></button> }
      @if (!statements) { <app-share [csv]="csvRows" [heading]="'Parties'" /> }
      @if (statements && !key()) { <button type="button" class="round-btn" (click)="csvStatements()" aria-label="Download CSV" title="Download CSV"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 11l5 5 5-5M5 20h14"/></svg></button> }
      @if (statements && !key()) { <app-share [csv]="csvStatementsRows" [heading]="side() === 'payable' ? 'To pay' : 'To receive'" [period]="asOn()" /> }
      @if (statements && key()) { <button type="button" class="round-btn" (click)="download()" aria-label="Download CSV" title="Download CSV"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 11l5 5 5-5M5 20h14"/></svg></button> }
      @if (statements && key()) { <app-share [csv]="downloadRows" [heading]="'Statement of ' + store.partyName(key())" [period]="period()" /> }
      @if (!statements && store.canEdit()) { <button class="round-btn" (click)="edit('')" aria-label="Add party"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></button> }
    </app-bar>
    <div class="page">
      @if (!statements) {
        <div class="row-btns">
          <label class="f" style="flex:1">Type
            <select (change)="typeFilter.set($any($event.target).value)">
              <option value="all" [selected]="typeFilter() === 'all'">All</option>
              @for (t of types; track t.v) { <option [value]="t.v" [selected]="t.v === typeFilter()">{{ t.l }}</option> }
            </select></label>
          <label class="f" style="flex:1">Sub type
            <select (change)="subFilter.set($any($event.target).value)">
              <option value="all" [selected]="subFilter() === 'all'">All</option>
              @for (t of store.subTypes(); track t) { <option [value]="t" [selected]="t === subFilter()">{{ t }}</option> }
            </select></label>
        </div>
        @if (subFilter() === 'Flat' && shownFlats().length) {
          @if (store.canEdit()) { <button class="btn ghost block" style="margin-bottom:12px" (click)="genDemand()">Generate maintenance demand up to this month</button> }
          @if (msg()) { <div class="banner ok">{{ msg() }}</div> }
        }
        <div class="list">
          @for (r of rows(); track r.id) {
            <div class="item" (click)="r.flat ? openFlat(r.flat) : open(r.id)">
              <div class="main" style="word-break:break-word"><div class="t">{{ r.name }}@if (r.person) { <span class="muted"> · {{ r.person }}</span> } <span class="chip" style="margin-left:6px">{{ r.type }}</span> <span class="chip">{{ r.sub }}</span></div>
                @for (d of details; track d.key) {
                  @if (r.rec[d.key]; as value) { <div class="s" style="white-space:normal">{{ d.label }}: {{ value }}</div> }
                }
                @if (r.contact) { <div class="s" style="white-space:normal">{{ r.contact }}</div> }
              </div>›
            </div>
          }
          @if (!shownParties().length && !shownFlats().length) { <div class="empty">{{ typeFilter() === 'all' && subFilter() === 'all' ? 'Nobody here yet. Add a party with ＋.' : 'Nobody matches these filters.' }}</div> }
        </div>
      }
      @else {
        <div class="seg">
          <button [class.on]="side()==='payable'" (click)="show(key(), 'payable')">Payable</button>
          <button [class.on]="side()==='receivable'" (click)="show(key(), 'receivable')">Receivable</button>
        </div>
        <p class="muted" style="margin:0 0 8px;font-size:12.5px">{{ store.fyLabel() }}: opening balance, bills and payments.</p>
        @if (side() === 'payable' && notes()) { <div class="banner">₹{{ fmt(notes()) }} of old invoice notes are not in the accounts and not counted here. Enter what is still unpaid under More → Opening balance.</div> }
        @if (key()) {
          <div class="stat" style="margin-bottom:12px">
            <div class="k">{{ side() === 'payable' ? 'To pay' : 'To receive' }} (below zero: paid in advance)</div>
            <div class="v" [class.out]="total().balance > 0">₹{{ fmt(total().balance) }}</div>
          </div>
          <div style="overflow-x:auto">
            <table class="tbl">
              <thead><tr><th>Date</th><th>Particulars</th><th class="num">Bill</th><th class="num">{{ side() === 'payable' ? 'Paid' : 'Received' }}</th><th class="num">Balance</th></tr></thead>
              <tbody>
                @for (l of lines(); track $index) {
                  <tr><td style="white-space:nowrap">{{ dd(l.date) }}</td><td style="word-break:break-word">{{ l.text }}</td>
                    <td class="num">{{ l.bill ? fmt(l.bill) : '' }}</td><td class="num">{{ l.paid ? fmt(l.paid) : '' }}</td><td class="num">{{ fmt(l.balance) }}</td></tr>
                } @empty { <tr><td colspan="5" class="empty">No bills or payments yet.</td></tr> }
              </tbody>
              <tfoot><tr style="background:var(--bg)"><td colspan="2"><b>Total</b></td><td class="num"><b>{{ fmt(total().bill) }}</b></td>
                <td class="num"><b>{{ fmt(total().paid) }}</b></td><td class="num"><b>{{ fmt(total().balance) }}</b></td></tr></tfoot>
            </table>
          </div>
          @if (direct().length) {
            <h3 style="margin:16px 0 4px;font-size:14px">{{ side() === 'payable' ? 'Paid directly to expense' : 'Received directly as income' }}</h3>
            <p class="muted" style="margin:0 0 6px;font-size:12.5px">Already settled, so not in the balance above.</p>
            <div style="overflow-x:auto">
              <table class="tbl">
                <thead><tr><th>Date</th><th>Particulars</th><th>Account head</th><th class="num">Amount</th></tr></thead>
                <tbody>
                  @for (l of direct(); track $index) {
                    <tr><td style="white-space:nowrap">{{ dd(l.date) }}</td><td style="word-break:break-word">{{ l.text }}</td><td>{{ store.ledgerName(l.account) }}</td><td class="num">{{ fmt(l.amount) }}</td></tr>
                  }
                </tbody>
                <tfoot><tr style="background:var(--bg)"><td colspan="3"><b>Total</b></td><td class="num"><b>{{ fmt(directTotal()) }}</b></td></tr></tfoot>
              </table>
            </div>
          }
        } @else {
          <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-bottom:12px">
            <div class="stat"><div class="k">Billed</div><div class="v" style="font-size:17px">₹{{ fmt(sum().bill) }}</div></div>
            <div class="stat"><div class="k">{{ side() === 'payable' ? 'Paid' : 'Received' }}</div><div class="v" style="font-size:17px;color:var(--brand)">₹{{ fmt(sum().paid) }}</div></div>
            <div class="stat"><div class="k">Balance</div><div class="v" style="font-size:17px" [class.out]="sum().balance > 0">₹{{ fmt(sum().balance) }}</div></div>
          </div>
          @if (list().length) {
            <div style="overflow-x:auto">
              <table class="tbl">
                <thead><tr><th>Party</th><th class="num">Billed</th><th class="num">{{ side() === 'payable' ? 'Paid' : 'Received' }}</th><th class="num">Balance</th>@if (hasDirect()) { <th class="num">Direct</th> }</tr></thead>
                <tbody>
                  @for (r of list(); track r.key) {
                    <tr class="click" (click)="show(r.key, side())"><td><b>{{ r.name }}</b></td>
                      <td class="num">{{ fmt(r.bill) }}</td><td class="num">{{ fmt(r.paid) }}</td><td class="num" [class.out]="r.balance > 0"><b>{{ fmt(r.balance) }}</b></td>@if (hasDirect()) { <td class="num">{{ r.direct ? fmt(r.direct) : '' }}</td> }</tr>
                  }
                </tbody>
                <tfoot><tr style="background:var(--bg)"><td><b>Total</b></td><td class="num"><b>{{ fmt(sum().bill) }}</b></td>
                  <td class="num"><b>{{ fmt(sum().paid) }}</b></td><td class="num"><b>{{ fmt(sum().balance) }}</b></td>@if (hasDirect()) { <td class="num"><b>{{ fmt(directSum()) }}</b></td> }</tr></tfoot>
              </table>
            </div>
          } @else { <div class="empty">Nothing to {{ side() === 'payable' ? 'pay' : 'receive' }} yet.</div> }
          @if (side() === 'receivable') { <p class="muted">Monthly maintenance is not counted here: it is on Flats Due.</p> }
          @if (unlinked()) { <p class="muted">{{ unlinked() }} bill(s) have no party and are not counted. Edit them under Receivables & Payables to choose one.</p> }
        }
      }
    </div>

    @if (viewing(); as v) {
      <app-sheet (closed)="viewing.set(null)">
        <h2 style="font-size:17px;margin-bottom:12px">{{ v.name }}</h2>
        @for (d of details; track d.key) {
          @if (v[d.key]; as value) { <p style="margin:0 0 6px;word-break:break-word"><span class="muted" style="margin-right:6px">{{ d.label }}:</span>{{ value }}</p> }
        }
        @for (ct of v.contacts ?? []; track $index) {
          <p style="margin:8px 0 0;word-break:break-word"><b>{{ ct.name || 'Contact ' + ($index + 1) }}</b>@if (ct.role && ct.role !== 'other') { <span class="muted"> · {{ roleName(ct.role) }}</span> }<br>
            @if (ct.phone) { <a [href]="'tel:' + ct.phone">{{ ct.phone }}</a> } @if (ct.phone && ct.email) { · } @if (ct.email) { <a [href]="'mailto:' + ct.email">{{ ct.email }}</a> }</p>
        }
      </app-sheet>
    }

    @if (editing() !== null) {
      <app-sheet (closed)="editing.set(null)">
        <h2 style="font-size:17px;margin-bottom:12px">{{ editing() ? 'Edit' : 'Add' }} party</h2>
        <label class="f">Type
          <select (change)="type.set($any($event.target).value)" [disabled]="isFlat()">
            @for (t of types; track t.v) { <option [value]="t.v" [selected]="t.v === type()">{{ t.l }}</option> }
          </select></label>
        <label class="f">Sub type
          <select (change)="setSub($any($event.target))" [disabled]="!!editing() && isFlat()">
            @for (t of store.subTypes(); track t) { @if (!editing() || t !== 'Flat' || isFlat()) { <option [value]="t" [selected]="t === sub()">{{ t }}</option> } }
            <option value="+new">＋ New sub type…</option>
          </select></label>
        <label class="f">{{ isFlat() ? 'Name (flat number)' : 'Name' }}<input [ngModel]="name()" (ngModelChange)="name.set($event)" [disabled]="isFlat() && !!editing()" [placeholder]="isFlat() ? 'e.g. 5A' : 'e.g. Lift AMC company'" maxlength="400"></label>
        @for (d of details.slice(0, 2); track d.key) {
          <label class="f">{{ d.label }} (optional)<input [type]="d.type" [attr.maxlength]="d.max" [ngModel]="form()[d.key] ?? ''" (ngModelChange)="set(d.key, $event)"></label>
        }
        @if (isFlat()) {
          <label class="f">Monthly maintenance (₹)<input type="number" inputmode="decimal" [ngModel]="monthly()" (ngModelChange)="monthly.set($event)"></label>
          <p class="muted" style="margin-top:-6px">Pending MMC and advances are entered under More → Opening balance.</p>
        }
        <div style="display:flex;gap:6px;align-items:center;overflow-x:auto;margin-bottom:8px" role="tablist" aria-label="Contacts">
          @for (ct of contacts(); track $index) {
            <button type="button" role="tab" class="btn small" style="flex:none;max-width:140px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"
              [class.ghost]="tab() !== $index" [attr.aria-selected]="tab() === $index" (click)="tab.set($index)">{{ main() === $index && contacts().length > 1 ? '★ ' : '' }}{{ ct.name?.trim() || (ct.role && ct.role !== 'other' ? roleName(ct.role) : 'Contact ' + ($index + 1)) }}</button>
          }
          <button type="button" class="btn ghost small" style="flex:none" (click)="addContact()" aria-label="Add contact">＋ Add</button>
        </div>
        @if (contacts()[tab()]; as ct) {
          <div role="tabpanel" style="border:1px solid var(--line);border-radius:12px;padding:10px 10px 0;margin-bottom:12px">
            <label style="display:flex;gap:8px;align-items:center;margin-bottom:12px">
              <input type="checkbox" role="switch" [checked]="main() === tab()" [disabled]="main() === tab()" (change)="main.set(tab())">
              Default contact (shown in the list)</label>
            <label class="f">Contact is
              <select (change)="setContact(tab(), 'role', $any($event.target).value)">
                @for (r of roles; track r.v) { <option [value]="r.v" [selected]="r.v === (ct.role ?? 'other')">{{ r.l }}</option> }
              </select></label>
            <label class="f">Name<input maxlength="200" [ngModel]="ct.name ?? ''" (ngModelChange)="setContact(tab(), 'name', $event)"></label>
            <div class="row-btns">
              <label class="f" style="flex:1">Mobile no.<input type="tel" maxlength="100" [ngModel]="ct.phone ?? ''" (ngModelChange)="setContact(tab(), 'phone', $event)"></label>
              <label class="f" style="flex:1">Other no.<input type="tel" maxlength="100" [ngModel]="ct.phone2 ?? ''" (ngModelChange)="setContact(tab(), 'phone2', $event)"></label>
            </div>
            <label class="f">Email<input type="email" maxlength="200" [ngModel]="ct.email ?? ''" (ngModelChange)="setContact(tab(), 'email', $event)"></label>
            <button type="button" class="btn small ghost" style="margin-bottom:10px" (click)="dropContact(tab())">Remove this contact</button>
          </div>
        }
        @for (d of details.slice(2); track d.key) {
          <label class="f">{{ d.label }} (optional)<input [type]="d.type" [attr.maxlength]="d.max" [ngModel]="form()[d.key] ?? ''" (ngModelChange)="set(d.key, $event)"></label>
        }
        @if (err()) { <div class="banner err">{{ err() }}</div> }
        <div class="row-btns">
          <button class="btn" style="flex:1" (click)="save()">Save</button>
          @if (editing() && !isFlat()) { <button class="btn danger" (click)="del()">Delete</button> }
        </div>
      </app-sheet>
    }
  `,
})
export class Vendors {
  csvRows = () => this.csv();
  csvStatementsRows = () => this.csvStatements();
  downloadRows = () => this.download();
  store = inject(Store);
  private router = inject(Router);
  statements = !!inject(ActivatedRoute).snapshot.data['statements'];
  viewing = signal<Vendor | null>(null);
  private params = toSignal(inject(ActivatedRoute).queryParamMap);
  fmt = money; dd = dispDate;
  details = DETAILS;
  form = signal<Partial<Record<DetailKey, string>>>({});
  set(key: DetailKey, value: string) { this.form.update(f => ({ ...f, [key]: value })); }
  contacts = signal<VendorContact[]>([]);
  /** Which contact's tab is open in the form. */
  tab = signal(0);
  /** The default contact, the one the list shows. It is saved as the first of the contacts. */
  main = signal(0);
  addContact() { this.contacts.update(a => [...a, {}]); this.tab.set(this.contacts().length - 1); }
  dropContact(i: number) { this.main.update(m => i === m ? 0 : i < m ? m - 1 : m); this.contacts.update(a => a.filter((_, n) => n !== i)); this.tab.set(Math.max(0, Math.min(i, this.contacts().length - 1))); }
  setContact(i: number, key: keyof VendorContact, value: string) { this.contacts.update(a => a.map((ct, n) => n === i ? { ...ct, [key]: value } : ct)); }
  editing = signal<string | null>(null); name = signal(''); err = signal(''); failed = signal(false);

  key = computed(() => this.params()?.get('id') ?? '');
  side = computed<Side>(() => this.params()?.get('side') === 'receivable' ? 'receivable' : 'payable');
  types = TYPES;
  roles = ROLES;
  roleName = (r: ContactRole) => ROLES.find(x => x.v === r)!.l;
  typeFilter = signal<'all' | Side>('all');
  subFilter = signal('all');
  type = signal<Side>('payable');
  sub = signal('Other');
  isFlat = computed(() => this.sub() === 'Flat');
  monthly = signal<number | null>(null);
  msg = signal('');
  typeName = (v: Vendor) => TYPES.find(t => t.v === typeOf(v))!.l;
  subOf = subTypeOf;
  shownParties = computed(() => this.store.vendors().filter(v => (this.typeFilter() === 'all' || typeOf(v) === this.typeFilter()) && (this.subFilter() === 'all' || subTypeOf(v) === this.subFilter())));
  /** Flats are receivables of sub type Flat. */
  shownFlats = computed(() => this.typeFilter() !== 'payable' && ['all', 'Flat'].includes(this.subFilter()) ? this.store.flatsList() : []);
  /** Parties and flats as one list, drawn the same way. */
  rows = computed<Row[]>(() => [
    ...this.shownParties().map(v => ({ id: v.id, name: v.name, type: this.typeName(v), sub: subTypeOf(v), rec: v, person: '', contact: this.contactLine(v.contacts?.[0]), flat: undefined })),
    // a flat's default contact is named beside its number
    ...this.shownFlats().map(f => { const c = flatContacts(f)[0]; return { id: f.id, name: f.flatNo, type: 'Receivable', sub: 'Flat', rec: f, person: c?.name ?? '', contact: this.contactLine(c && { ...c, name: '' }), flat: f }; }),
  ]);
  /** A flat's sub type fixes its type; a new sub type is added to the list here. */
  setSub(select: HTMLSelectElement) {
    let value = select.value;
    if (value === '+new') {
      const name = (prompt('Name of the new sub type, e.g. Shop') ?? '').trim().slice(0, 50);
      const known = this.store.subTypes().find(t => t.toLowerCase() === name.toLowerCase());
      if (name && !known) this.store.addSubType(name);
      value = known ?? (name || this.sub());
      // someone already saved as a party cannot be turned into a flat, which is a different record
      if (value === 'Flat' && this.editing() && !this.isFlat()) { alert('To add a flat, close this and add a new party with sub type Flat.'); value = this.sub(); }
    }
    this.sub.set(value);
    if (value === 'Flat') this.type.set('receivable');
    // a new flat's first contact is its owner, or its name and mobile would not show as the owner's
    if (!this.editing()) this.contacts.update(list => {
      if (value !== 'Flat') return list.map(ct => ct.role === 'owner' && !ct.name && !ct.phone ? { ...ct, role: 'other' as const } : ct);
      const first = list.some(ct => ct.role === 'owner') ? -1 : list.findIndex(ct => (ct.role ?? 'other') === 'other');
      return list.map((ct, i) => i === first ? { ...ct, role: 'owner' as const } : ct);
    });
    setTimeout(() => select.value = value);   // after the list has the new entry
  }
  /** Into the flat's form; someone who cannot change the books gets its statement. */
  openFlat(f: Flat) { if (this.store.canEdit()) this.editFlat(f); else this.router.navigate(['/flats', f.flatNo]); }

  private sideDirect = computed(() => this.store.directLines().filter(l => l.side === this.side()));
  direct = computed(() => this.sideDirect().filter(l => l.key === this.key()));
  directTotal = computed(() => this.direct().reduce((s, l) => s + l.amount, 0));
  directSum = computed(() => this.sideDirect().reduce((s, l) => s + l.amount, 0));
  hasDirect = computed(() => this.sideDirect().length > 0);
  list = computed(() => {
    const all = this.store.partyLines(), side = this.side(), direct = this.sideDirect();
    return [...new Set([...all.filter(l => l.side === side), ...direct].map(l => l.key))]
      .map(key => ({ key, name: this.store.partyName(key), ...balance(all, side, key), direct: direct.filter(l => l.key === key).reduce((s, l) => s + l.amount, 0) }))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  });
  sum = computed(() => balance(this.store.partyLines(), this.side()));
  unlinked = computed(() => this.store.invoices().filter(i => !i.flatNo && !this.store.vendorName(i.vendorId)).length);
  lines = computed(() => this.linesOf(this.key()));
  /** Invoices kept as notes from before bills were posted. */
  notes = computed(() => this.store.invoices().filter(i => !posted(i) && partyKey(i) && (!this.key() || partyKey(i) === this.key())).reduce((s, i) => s + i.amount, 0));
  total = computed(() => balance(this.store.partyLines(), this.side(), this.key()));

  constructor() { this.store.loadVendorPayments().catch(() => this.failed.set(true)); }

  private linesOf(key: string): Line[] {
    let running = 0;
    return (this.store.partyLines()).filter(l => l.key === key && l.side === this.side()).map(l => ({ ...l, balance: (running += l.bill - l.paid) }));
  }

  show(key: string, side: Side) { this.router.navigate(['/vendor-statements'], { queryParams: { id: key || null, side }, replaceUrl: !key || key === this.key() }); }
  /** Straight into the form; someone who cannot change the books gets a read-only view. */
  open(id: string) { if (this.store.canEdit()) this.edit(id); else this.viewing.set(this.store.vendors().find(v => v.id === id) ?? null); }
  contactLine(c?: VendorContact) { return [c?.name, c?.phone || c?.phone2, c?.email].filter(x => x).join(' · '); }
  private fill(id: string, sub: string, type: Side, name: string, rec: Partial<Record<DetailKey, string>> | undefined, contacts: VendorContact[]) {
    this.sub.set(sub); this.type.set(type); this.name.set(name);
    this.form.set(Object.fromEntries(DETAILS.map(d => [d.key, rec?.[d.key] ?? ''])));
    this.contacts.set(contacts.map(ct => ({ ...ct })));
    this.tab.set(0); this.main.set(0); this.err.set(''); this.editing.set(id);
  }
  /** A new one starts as what the list is filtered to, with an empty contact to fill in. */
  edit(id: string) {
    const old = this.store.vendors().find(v => v.id === id);
    if (!old) {
      const f = this.typeFilter(), sub = this.subFilter() === 'all' ? 'Other' : this.subFilter();
      if (sub === 'Flat') { this.editFlat(null); return; }
      this.monthly.set(this.store.defaultMaintenance());
      this.fill('', sub, f !== 'all' ? f : sub !== 'Other' ? 'receivable' : 'payable', '', undefined, [{ role: 'other' }]);
      return;
    }
    this.monthly.set(this.store.defaultMaintenance());
    this.fill(id, subTypeOf(old), typeOf(old), old.name, old, old.contacts?.length ? old.contacts : [{ role: 'other' }]);
  }
  private editFlat(f: Flat | null) {
    this.monthly.set(paiseToRupees(f?.monthlyMaintenance ?? rupeesToPaise(this.store.defaultMaintenance())));
    const contacts = f ? flatContacts(f) : [];
    this.fill(f?.id ?? '', 'Flat', 'receivable', f?.flatNo ?? '', f ?? undefined, contacts.length ? contacts : [{ role: 'owner' }]);
  }
  private cleanContacts(): VendorContact[] {
    const all = this.contacts(), main = all[this.main()];
    return [...(main ? [main] : []), ...all.filter(ct => ct !== main)]
      .map(ct => ({ role: ct.role ?? 'other', name: ct.name?.trim() || undefined, phone: ct.phone?.trim() || undefined, phone2: ct.phone2?.trim() || undefined, email: ct.email?.trim() || undefined }))
      .filter(ct => ct.name || ct.phone || ct.phone2 || ct.email);
  }
  private details_() { return Object.fromEntries(DETAILS.map(d => [d.key, this.form()[d.key]?.trim() || undefined])); }
  private saveFlat() {
    const id = this.editing()!, no = this.name().trim().toUpperCase();
    if (!no) { this.err.set('Enter the flat number'); return; }
    if (no.length > 20) { this.err.set('A flat number can have at most 20 characters'); return; }
    const existing = this.store.master()!.flats.find(x => !x.deleted && x.flatNo.toUpperCase() === no);
    if (existing && existing.id !== id) { this.err.set('This flat already exists'); return; }
    const contacts = this.cleanContacts(), owner = contacts.find(c => c.role === 'owner'), tenant = contacts.find(c => c.role === 'tenant');
    this.store.saveFlat({
      ...existing, id: id || 'flat-' + no, flatNo: no, contacts, ...this.details_(),
      // reports and statement matching read the owner and tenant from these
      ownerName: owner?.name ?? '', ownerMobile: owner?.phone, ownerContact: owner?.phone2,
      tenantName: tenant?.name, tenantMobile: tenant?.phone, tenantContact: tenant?.phone2,
      monthlyMaintenance: rupeesToPaise(this.monthly() ?? 0), active: true, rev: existing?.rev ?? 0, updatedAt: '', updatedBy: '',
    });
    this.editing.set(null);
  }
  async genDemand() {
    this.msg.set('');
    const t = todayIso(), r = this.store.range();
    const n = this.store.generateDemands((t < r.from ? r.from : t > r.to ? r.to : t).slice(0, 7));
    if (!n) this.msg.set('Demand already generated up to this month.');
    else if (await this.store.settled()) this.msg.set(`${n} demand entries created.`);
  }
  save() {
    if (this.isFlat()) { this.saveFlat(); return; }
    const id = this.editing()!, name = this.name().trim();
    if (!name) { this.err.set('Enter the name'); return; }
    if (this.store.vendors().some(v => v.id !== id && v.name.toLowerCase() === name.toLowerCase())) { this.err.set('This name is already in the list'); return; }
    const old = this.store.vendors().find(v => v.id === id);
    this.store.saveVendor({ id: id || uuid(), name, type: this.type(), subType: this.sub(), ...this.details_(), contacts: this.cleanContacts(), rev: old?.rev ?? 0, updatedAt: '', updatedBy: '' });
    this.editing.set(null);
  }
  del() {
    const id = this.editing()!, name = this.store.vendorName(id);
    if (!this.store.vendorPayments()) { alert('Payments of earlier years are not read yet. Try again in a moment.'); return; }
    if (this.store.invoices().some(i => i.vendorId === id) || this.store.vendorPayments()!.some(p => p.vendorId === id) || this.store.vendorHasOpening(id)) { alert(`${name} has bills, payments or an opening balance. Remove those links before deleting it.`); return; }
    if (!confirm(`Delete ${name}?`)) return;
    this.store.removeVendor(id);
    this.editing.set(null);
  }
  // what is owed does not restart each year, so these run from the first thing owed to today
  asOn() { return asOnText(todayIso()); }
  period() { const first = this.lines()[0]?.date; return first ? periodText(first, todayIso()) : this.asOn(); }
  /** What is owed to a supplier is a credit balance, what a party owes us a debit one; the other way round is negative. */
  private balanceHead() { return this.side() === 'payable' ? 'Balance (+Cr / -Dr)' : 'Balance (+Dr / -Cr)'; }
  download() {
    const f = (p: number) => (p / 100).toFixed(2), t = this.total(), name = this.store.partyName(this.key());
    downloadCsv(`statement-${name}-${this.side()}.csv`, [
      ['Date', 'Particulars', 'Bill', this.side() === 'payable' ? 'Paid' : 'Received', this.balanceHead()],
      ...this.lines().map(l => [l.date, l.text, l.bill ? f(l.bill) : '', l.paid ? f(l.paid) : '', f(l.balance)]),
      ['', 'Total', f(t.bill), f(t.paid), f(t.balance)],
      ...(this.direct().length ? [[], [this.side() === 'payable' ? 'Paid directly to expense (not in the balance)' : 'Received directly as income (not in the balance)'],
        ['Date', 'Particulars', 'Account head', 'Amount'], ...this.direct().map(l => [l.date, l.text, this.store.ledgerName(l.account), f(l.amount)]),
        ['', 'Total', '', f(this.directTotal())]] : [])]);
  }
  /** The party list, one line for each contact. */
  csv() {
    downloadCsv('parties.csv', [['Name', 'Type', 'Sub type', 'Address', 'GSTIN', 'Notes', 'Contact is', 'Contact name', 'Mobile', 'Other number', 'Email'],
      ...[...this.shownFlats().map(f => ({ name: f.flatNo, type: 'Receivable', sub: 'Flat', rec: f, contacts: flatContacts(f) })),
        ...this.shownParties().map(v => ({ name: v.name, type: this.typeName(v), sub: subTypeOf(v), rec: v, contacts: v.contacts ?? [] }))]
        .flatMap(p => (p.contacts.length ? p.contacts : [{} as VendorContact]).map(c => [p.name, p.type, p.sub, p.rec.address ?? '', p.rec.gstin ?? '', p.rec.notes ?? '',
          c.role ? this.roleName(c.role) : '', c.name ?? '', c.phone ?? '', c.phone2 ?? '', c.email ?? '']))]);
  }
  csvStatements() {
    const f = (p: number) => (p / 100).toFixed(2), t = this.sum();
    downloadCsv(`${this.side()}-by-party.csv`, [['Party', 'Billed', this.side() === 'payable' ? 'Paid' : 'Received', this.balanceHead()],
      ...this.list().map(r => [r.name, f(r.bill), f(r.paid), f(r.balance)]), ['Total', f(t.bill), f(t.paid), f(t.balance)]]);
  }
}
