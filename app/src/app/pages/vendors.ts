import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { AppBar, Sheet } from '../ui';
import { Store } from '../core/store.service';
import { Vendor, VendorContact } from '../core/models';
import { dispDate, downloadCsv, money, uuid } from '../core/utils';
import { ShareButtons } from '../core/share-buttons';

const DETAILS = [
  { key: 'address', label: 'Address', type: 'text', max: 1000 },
  { key: 'gstin', label: 'GSTIN', type: 'text', max: 20 },
  { key: 'notes', label: 'Notes', type: 'text', max: 2000 },
] as const;
type DetailKey = typeof DETAILS[number]['key'];

interface Line { date: string; text: string; invoice: number; paid: number; balance: number; }

/**
 * /vendors keeps the list itself: tapping a vendor edits it. /vendor-statements shows the money: each balance and,
 * with ?id=, one vendor's statement, invoices less the payments linked to that vendor.
 */
@Component({
  selector: 'app-vendors',
  imports: [AppBar, Sheet, FormsModule, ShareButtons],
  template: `
    <app-bar [title]="statements ? vendor()?.name ?? 'Vendor statements' : 'Vendors'" [back]="true">
      @if (!statements) { <button type="button" class="round-btn" (click)="csv()" aria-label="Download CSV" title="Download CSV"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 11l5 5 5-5M5 20h14"/></svg></button> }
      @if (!statements) { <app-share [csv]="csvRows" [heading]="'Vendors'" /> }
      @if (statements && !vendor()) { <button type="button" class="round-btn" (click)="csvStatements()" aria-label="Download CSV" title="Download CSV"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 11l5 5 5-5M5 20h14"/></svg></button> }
      @if (statements && !vendor()) { <app-share [csv]="csvStatementsRows" [heading]="'Vendor statements'" /> }
      @if (statements && vendor() && store.vendorPayments()) { <button type="button" class="round-btn" (click)="download()" aria-label="Download CSV" title="Download CSV"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 11l5 5 5-5M5 20h14"/></svg></button> }
      @if (statements && vendor() && store.vendorPayments()) { <app-share [csv]="downloadRows" [heading]="'Statement of ' + vendor()!.name" /> }
      @if (!statements && store.canEdit()) { <button class="round-btn" (click)="edit('')" aria-label="Add vendor"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></button> }
    </app-bar>
    <div class="page">
      @if (!statements) {
        <div class="list">
          @for (v of store.vendors(); track v.id) {
            <div class="item" (click)="open(v.id)">
              <div class="main" style="word-break:break-word"><div class="t">{{ v.name }}</div>
                @for (d of details; track d.key) {
                  @if (v[d.key]; as value) { <div class="s" style="white-space:normal">{{ d.label }}: {{ value }}</div> }
                }
                @for (ct of v.contacts ?? []; track $index) { <div class="s" style="white-space:normal">{{ contactLine(ct) }}</div> }
              </div>›
            </div>
          } @empty { <div class="empty">No vendors yet. Add one with ＋.</div> }
        </div>
      }
      @else if (failed()) { <div class="banner err">Could not read the earlier years, so balances are not shown. Check the connection and open this screen again.</div> }
      @else if (!store.vendorPayments()) { <p><span class="spin"></span> Loading…</p> }
      @else if (vendor()) {
        <div class="stat" style="margin-bottom:12px">
          <div class="k">Balance</div>
          <div class="v" [class.out]="total().balance > 0">₹{{ fmt(total().balance) }}</div>
        </div>
        <div style="overflow-x:auto">
          <table class="tbl">
            <thead><tr><th>Date</th><th>Particulars</th><th class="num">Invoice</th><th class="num">Payment</th><th class="num">Balance</th></tr></thead>
            <tbody>
              @for (l of lines(); track $index) {
                <tr><td style="white-space:nowrap">{{ dd(l.date) }}</td><td style="word-break:break-word">{{ l.text }}</td>
                  <td class="num">{{ l.invoice ? fmt(l.invoice) : '' }}</td><td class="num">{{ l.paid ? fmt(l.paid) : '' }}</td><td class="num">{{ fmt(l.balance) }}</td></tr>
              } @empty { <tr><td colspan="5" class="empty">No invoices or payments yet.</td></tr> }
            </tbody>
            <tfoot><tr style="background:var(--bg)"><td colspan="2"><b>Total</b></td><td class="num"><b>{{ fmt(total().invoice) }}</b></td>
              <td class="num"><b>{{ fmt(total().paid) }}</b></td><td class="num"><b>{{ fmt(total().balance) }}</b></td></tr></tfoot>
          </table>
        </div>
      } @else {
        <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-bottom:12px">
          <div class="stat"><div class="k">Total</div><div class="v" style="font-size:17px">₹{{ fmt(sum().invoice) }}</div></div>
          <div class="stat"><div class="k">Paid</div><div class="v" style="font-size:17px;color:var(--brand)">₹{{ fmt(sum().paid) }}</div></div>
          <div class="stat"><div class="k">Balance</div><div class="v" style="font-size:17px" [class.out]="sum().balance > 0">₹{{ fmt(sum().balance) }}</div></div>
        </div>
        @if (list().length) {
          <div style="overflow-x:auto">
            <table class="tbl">
              <thead><tr><th>Vendor</th><th class="num">Total</th><th class="num">Paid</th><th class="num">Balance</th></tr></thead>
              <tbody>
                @for (r of list(); track r.id) {
                  <tr class="click" (click)="show(r.id)"><td><b>{{ r.name }}</b></td>
                    <td class="num">{{ fmt(r.invoice) }}</td><td class="num">{{ fmt(r.paid) }}</td><td class="num" [class.out]="r.balance > 0"><b>{{ fmt(r.balance) }}</b></td></tr>
                }
              </tbody>
              <tfoot><tr style="background:var(--bg)"><td><b>Total</b></td><td class="num"><b>{{ fmt(sum().invoice) }}</b></td>
                <td class="num"><b>{{ fmt(sum().paid) }}</b></td><td class="num"><b>{{ fmt(sum().balance) }}</b></td></tr></tfoot>
            </table>
          </div>
        } @else { <div class="empty">No vendors yet. Add them under More → Vendors.</div> }
        @if (unlinked()) { <p class="muted">{{ unlinked() }} invoice(s) have no vendor and are not counted. Edit them under Invoices to choose one.</p> }
      }
    </div>

    @if (viewing(); as v) {
      <app-sheet (closed)="viewing.set(null)">
        <h2 style="font-size:17px;margin-bottom:12px">{{ v.name }}</h2>
        @for (d of details; track d.key) {
          @if (v[d.key]; as value) { <p style="margin:0 0 6px;word-break:break-word"><span class="muted" style="margin-right:6px">{{ d.label }}:</span>{{ value }}</p> }
        }
        @for (ct of v.contacts ?? []; track $index) {
          <p style="margin:8px 0 0;word-break:break-word"><b>{{ ct.name || 'Contact ' + ($index + 1) }}</b><br>
            @if (ct.phone) { <a [href]="'tel:' + ct.phone">{{ ct.phone }}</a> } @if (ct.phone && ct.email) { · } @if (ct.email) { <a [href]="'mailto:' + ct.email">{{ ct.email }}</a> }</p>
        }
      </app-sheet>
    }

    @if (editing() !== null) {
      <app-sheet (closed)="editing.set(null)">
        <h2 style="font-size:17px;margin-bottom:12px">{{ editing() ? 'Edit' : 'Add' }} vendor</h2>
        <label class="f">Vendor name<input [ngModel]="name()" (ngModelChange)="name.set($event)" placeholder="e.g. Lift AMC company" maxlength="400"></label>
        @for (d of details; track d.key) {
          <label class="f">{{ d.label }} (optional)<input [type]="d.type" [attr.maxlength]="d.max" [ngModel]="form()[d.key] ?? ''" (ngModelChange)="set(d.key, $event)"></label>
          @if (d.key === 'notes') {
            <div style="display:flex;gap:6px;align-items:center;overflow-x:auto;margin-bottom:8px" role="tablist" aria-label="Contacts">
              @for (ct of contacts(); track $index) {
                <button type="button" role="tab" class="btn small" style="flex:none;max-width:140px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"
                  [class.ghost]="tab() !== $index" [attr.aria-selected]="tab() === $index" (click)="tab.set($index)">{{ ct.name?.trim() || 'Contact ' + ($index + 1) }}</button>
              }
              <button type="button" class="btn ghost small" style="flex:none" (click)="addContact()" aria-label="Add contact">＋ Add</button>
            </div>
            @if (contacts()[tab()]; as ct) {
              <div role="tabpanel" style="border:1px solid var(--line);border-radius:12px;padding:10px 10px 0;margin-bottom:12px">
                <label class="f">Contact person<input maxlength="200" [ngModel]="ct.name ?? ''" (ngModelChange)="setContact(tab(), 'name', $event)"></label>
                <label class="f">Contact number<input type="tel" maxlength="100" [ngModel]="ct.phone ?? ''" (ngModelChange)="setContact(tab(), 'phone', $event)"></label>
                <label class="f">Email<input type="email" maxlength="200" [ngModel]="ct.email ?? ''" (ngModelChange)="setContact(tab(), 'email', $event)"></label>
                <button type="button" class="btn small ghost" style="margin-bottom:10px" (click)="dropContact(tab())">Remove this contact</button>
              </div>
            }
          }
        }
        @if (err()) { <div class="banner err">{{ err() }}</div> }
        <div class="row-btns">
          <button class="btn" style="flex:1" (click)="save()">Save</button>
          @if (editing()) { <button class="btn danger" (click)="del()">Delete</button> }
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
  addContact() { this.contacts.update(a => [...a, {}]); this.tab.set(this.contacts().length - 1); }
  dropContact(i: number) { this.contacts.update(a => a.filter((_, n) => n !== i)); this.tab.set(Math.max(0, Math.min(i, this.contacts().length - 1))); }
  setContact(i: number, key: keyof VendorContact, value: string) { this.contacts.update(a => a.map((ct, n) => n === i ? { ...ct, [key]: value } : ct)); }
  editing = signal<string | null>(null); name = signal(''); err = signal(''); failed = signal(false);

  vendor = computed(() => this.store.vendors().find(v => v.id === this.params()?.get('id')));
  list = computed(() => this.store.vendors().map(v => ({ id: v.id, name: v.name, ...this.totals(v.id) })));
  sum = computed(() => this.list().reduce((s, v) => ({ invoice: s.invoice + v.invoice, paid: s.paid + v.paid, balance: s.balance + v.balance }), { invoice: 0, paid: 0, balance: 0 }));
  unlinked = computed(() => this.store.invoices().filter(i => !this.store.vendorName(i.vendorId)).length);
  lines = computed(() => this.linesOf(this.vendor()?.id ?? ''));
  total = computed(() => this.totals(this.vendor()?.id ?? ''));

  constructor() { this.store.loadVendorPayments().catch(() => this.failed.set(true)); }

  private linesOf(id: string): Line[] {
    const rows = [
      ...this.store.invoices().filter(i => i.vendorId === id)
        .map(i => ({ date: i.date, text: ['Invoice', i.reference, i.narration].filter(x => x).join(' · '), invoice: i.amount, paid: 0 })),
      ...(this.store.vendorPayments() ?? []).filter(p => p.vendorId === id)
        .map(p => ({ date: p.date, text: `${p.mode} payment · ${p.text}`, invoice: 0, paid: p.amount })),
    ].sort((a, b) => a.date.localeCompare(b.date) || b.invoice - a.invoice);
    let balance = 0;
    return rows.map(r => ({ ...r, balance: (balance += r.invoice - r.paid) }));
  }
  private totals(id: string) {
    const l = this.linesOf(id);
    const invoice = l.reduce((s, x) => s + x.invoice, 0), paid = l.reduce((s, x) => s + x.paid, 0);
    return { invoice, paid, balance: invoice - paid };
  }

  show(id: string) { this.router.navigate(['/vendor-statements'], { queryParams: { id } }); }
  /** Straight into the form; someone who cannot change the books gets a read-only view. */
  open(id: string) { if (this.store.canEdit()) this.edit(id); else this.viewing.set(this.store.vendors().find(v => v.id === id) ?? null); }
  contactLine(c: VendorContact) { return [c.name, c.phone, c.email].filter(x => x).join(' · '); }
  edit(id: string) {
    const old = this.store.vendors().find(v => v.id === id);
    // a new vendor starts with one empty contact to fill in
    this.contacts.set(old?.contacts?.length ? old.contacts.map(ct => ({ ...ct })) : [{}]);
    this.tab.set(0);
    this.form.set(Object.fromEntries(DETAILS.map(d => [d.key, old?.[d.key] ?? ''])));
    this.name.set(this.store.vendorName(id)); this.err.set(''); this.editing.set(id);
  }
  save() {
    const id = this.editing()!, name = this.name().trim();
    if (!name) { this.err.set('Enter the vendor name'); return; }
    if (this.store.vendors().some(v => v.id !== id && v.name.toLowerCase() === name.toLowerCase())) { this.err.set('This vendor is already in the list'); return; }
    const old = this.store.vendors().find(v => v.id === id);
    const details = Object.fromEntries(DETAILS.map(d => [d.key, this.form()[d.key]?.trim() || undefined]));
    const contacts = this.contacts()
      .map(ct => ({ name: ct.name?.trim() || undefined, phone: ct.phone?.trim() || undefined, email: ct.email?.trim() || undefined }))
      .filter(ct => ct.name || ct.phone || ct.email);
    this.store.saveVendor({ id: id || uuid(), name, ...details, contacts, rev: old?.rev ?? 0, updatedAt: '', updatedBy: '' });
    this.editing.set(null);
  }
  del() {
    const id = this.editing()!, name = this.store.vendorName(id);
    if (!this.store.vendorPayments()) { alert('Payments of earlier years are not read yet. Try again in a moment.'); return; }
    if (this.linesOf(id).length) { alert(`${name} has invoices or payments. Remove those links before deleting the vendor.`); return; }
    if (!confirm(`Delete ${name}?`)) return;
    this.store.removeVendor(id);
    this.editing.set(null);
  }
  download() {
    const f = (p: number) => (p / 100).toFixed(2), t = this.total();
    downloadCsv(`statement-${this.vendor()!.name}.csv`, [
      ['Date', 'Particulars', 'Invoice', 'Payment', 'Balance'],
      ...this.lines().map(l => [l.date, l.text, l.invoice ? f(l.invoice) : '', l.paid ? f(l.paid) : '', f(l.balance)]),
      ['', 'Total', f(t.invoice), f(t.paid), f(t.balance)]]);
  }
  /** The list of vendors, one line for each contact. */
  csv() {
    downloadCsv('vendors.csv', [['Vendor', 'Address', 'GSTIN', 'Notes', 'Contact person', 'Contact number', 'Email'],
      ...this.store.vendors().flatMap(v => (v.contacts?.length ? v.contacts : [{} as VendorContact])
        .map(c => [v.name, v.address ?? '', v.gstin ?? '', v.notes ?? '', c.name ?? '', c.phone ?? '', c.email ?? '']))]);
  }
  csvStatements() {
    if (!this.store.vendorPayments()) return;   // balances without the earlier years would be wrong
    const f = (p: number) => (p / 100).toFixed(2), t = this.sum();
    downloadCsv('vendor-statements.csv', [['Vendor', 'Total', 'Paid', 'Balance'],
      ...this.list().map(r => [r.name, f(r.invoice), f(r.paid), f(r.balance)]), ['Total', f(t.invoice), f(t.paid), f(t.balance)]]);
  }
}
