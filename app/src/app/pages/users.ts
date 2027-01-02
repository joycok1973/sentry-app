import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AppBar, Sheet } from '../ui';
import { ApiService, FlatOwner, Role } from '../core/api.service';
import { Store } from '../core/store.service';
import { downloadCsv } from '../core/utils';
import { ShareButtons } from '../core/share-buttons';

type AnyRole = Role | 'owner';
interface Row { user: string; role: Role; }
const LABEL: Record<Role, string> = { admin: 'Admin', write: 'Editor', read: 'Viewer' };

/** Add, change and remove the people of this association, and approve those who registered. Admins only. */
@Component({
  selector: 'app-users',
  imports: [AppBar, Sheet, FormsModule, ShareButtons],
  template: `
    <app-bar title="Users" [back]="true">
      <button type="button" class="round-btn" (click)="csv()" aria-label="Download CSV" title="Download CSV"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 11l5 5 5-5M5 20h14"/></svg></button>
      <app-share [csv]="shareRows" [heading]="'Users'" />
      <button class="round-btn" (click)="edit(null)" aria-label="Add user"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></button>
    </app-bar>
    <div class="page">
      @if (error() && !open()) { <div class="banner err">{{ error() }}</div> }
      @if (msg()) { <div class="banner ok">{{ msg() }}</div> }
      @if (waiting().length) {
        <h3 style="margin:0 0 8px">Waiting for approval ({{ waiting().length }})</h3>
        <div class="list" style="margin-bottom:14px">
          @for (o of waiting(); track o.user) {
            <div class="item" (click)="editOwner(o)">
              <div class="main"><div class="t">{{ o.user }}</div><div class="s">{{ o.name }} · {{ o.flatAsked ? 'flat ' + o.flatAsked : 'no flat given' }} · {{ o.mobile }}</div></div><span class="chip warn">approve?</span>
            </div>
          }
        </div>
      }
      <div class="list">
        @for (u of users(); track u.user) {
          <div class="item" (click)="edit(u)">
            <div class="main"><div class="t">{{ u.user }} @if (isMe(u.user)) { <span class="muted">· you</span> }</div><div class="s">{{ label[u.role] }}</div></div>›
          </div>
        }
        @for (o of approved(); track o.user) {
          <div class="item" (click)="editOwner(o)">
            <div class="main"><div class="t">{{ o.user }}</div><div class="s">Flat owner · {{ o.flats.join(', ') }} · {{ o.name }}</div></div>›
          </div>
        }
      </div>
    </div>

    @if (open()) {
      <app-sheet (closed)="open.set(false)">
        <h2 style="font-size:17px;margin-bottom:12px">{{ pending() ? 'Approve registration' : (existing() ? 'Edit' : 'Add') + ' user' }}</h2>
        @if (owner(); as o) {
          <p class="muted" style="margin:0 0 10px">{{ o.name }} · mobile {{ o.mobile }}@if (!o.approved) { · {{ o.flatAsked ? 'gave flat ' + o.flatAsked : 'no flat given' }} }</p>
          @if (!o.approved && o.flatAsked) {
            @if (mobileMatches()) { <div class="banner ok">The mobile number matches a contact of flat {{ o.flatAsked }} in Parties ✓</div> }
            @else { <div class="banner">This mobile number is not among the contacts of flat {{ o.flatAsked }}. Make sure who is asking before you approve.</div> }
          }
        }
        <label class="f">Username<input autocomplete="off" autocapitalize="off" [disabled]="!!existing()" [ngModel]="name()" (ngModelChange)="name.set($event)"></label>
        <label class="f">{{ existing() ? 'New password (leave blank to keep)' : 'Password' }}<input type="password" autocomplete="new-password" [ngModel]="password()" (ngModelChange)="password.set($event)"></label>
        @if (!owner() || pending()) {
          <label class="f">Role
            <select [ngModel]="role()" (ngModelChange)="role.set($event)" [disabled]="isMe(existing())">
              @if (pending()) { <option value="">Choose the role…</option> }
              <option value="admin">Admin: books and users</option>
              <option value="write">Editor: books</option>
              <option value="read">Viewer: read only</option>
              @if (!existing() || pending()) { <option value="owner">Flat owner: own statement only</option> }
            </select>
          </label>
        }
        @if (role() === 'owner') {
          @if (!existing()) {
            <label class="f">Owner's name<input [ngModel]="fullName()" (ngModelChange)="fullName.set($event)"></label>
            <label class="f">Mobile number<input type="tel" [ngModel]="mobile()" (ngModelChange)="mobile.set($event)"></label>
          }
          <p class="muted" style="margin:0 0 6px;font-size:13px">Flat</p>
          <div class="row-btns" style="flex-wrap:wrap;align-items:center;margin-bottom:12px">
              @for (f of flats(); track f) { <button type="button" class="btn small ghost" (click)="dropFlat(f)" [attr.aria-label]="'Remove flat ' + f">{{ f }} ✕</button> }
              @if (adding()) {
                <select class="in" aria-label="Add another flat" (change)="addFlat($any($event.target))">
                  <option value="">Choose the flat to add…</option>
                  @for (f of allFlats(); track f.flatNo) { @if (!flats().includes(f.flatNo)) { <option [value]="f.flatNo">{{ f.flatNo }} {{ f.ownerName }}</option> } }
                </select>
              } @else { <button type="button" class="btn small ghost" (click)="adding.set(true)">+ Add flat</button> }
          </div>
        }
        @if (error()) { <div class="banner err">{{ error() }}</div> }
        <button class="btn block" [disabled]="busy()" (click)="save()">{{ pending() ? 'Approve' : 'Save' }}</button>
        @if (existing() && !isMe(existing())) {
          <button class="btn ghost block" style="margin-top:10px" [disabled]="busy()" (click)="remove()">{{ pending() ? 'Reject' : 'Remove user' }}</button>
        }
      </app-sheet>
    }
  `,
})
export class Users {
  shareRows = () => this.csv();
  private api = inject(ApiService);
  private store = inject(Store);
  private router = inject(Router);
  label = LABEL;
  users = signal<Row[]>([]); open = signal(false); existing = signal(''); busy = signal(false); error = signal(''); msg = signal('');
  name = signal(''); password = signal(''); role = signal<AnyRole | ''>('write');
  pending = computed(() => !!this.owner() && !this.owner()!.approved);
  owners = signal<FlatOwner[]>([]); owner = signal<FlatOwner | null>(null);
  waiting = computed(() => this.owners().filter(o => !o.approved));
  approved = computed(() => this.owners().filter(o => o.approved));
  flats = signal<string[]>([]); adding = signal(false); fullName = signal(''); mobile = signal('');
  allFlats = computed(() => (this.store.master()?.flats ?? []).filter(f => !f.deleted)
    .sort((a, b) => a.flatNo.localeCompare(b.flatNo, undefined, { numeric: true })));
  mobileMatches = computed(() => {
    const o = this.owner();
    if (!o) return false;
    const flat = this.allFlats().find(f => f.flatNo.toLowerCase() === o.flatAsked.toLowerCase());
    const last = (n?: string) => (n ?? '').replace(/\D/g, '').slice(-10);
    const known = [flat?.phone, flat?.ownerMobile, flat?.tenantMobile, ...(flat?.contacts ?? []).flatMap(c => [c.phone, c.phone2])];
    return known.some(n => last(n) === last(o.mobile) && last(n).length === 10);
  });
  addFlat(box: HTMLSelectElement) {
    if (box.value && !this.flats().includes(box.value)) this.flats.update(f => [...f, box.value]);
    box.value = '';
    this.adding.set(false);
  }
  dropFlat(flat: string) { this.flats.update(f => f.filter(x => x !== flat)); }

  constructor() { this.run(() => this.load()); }

  isMe = (user: string) => !!user && user.toLowerCase() === this.store.user().toLowerCase();
  private async load() {
    const [users, owners] = await Promise.all([this.api.users(), this.api.owners()]);
    this.users.set(users); this.owners.set(owners);
  }

  private async run(work: () => Promise<void>) {
    this.error.set(''); this.busy.set(true);
    try { await work(); }
    catch (e) { this.error.set(e instanceof Error ? e.message : 'Failed'); }
    finally { this.busy.set(false); }
  }

  edit(u: Row | null) {
    this.error.set(''); this.msg.set('');
    this.owner.set(null); this.flats.set([]); this.adding.set(false); this.fullName.set(''); this.mobile.set('');
    this.existing.set(u?.user ?? ''); this.name.set(u?.user ?? ''); this.password.set(''); this.role.set(u?.role ?? 'write');
    this.open.set(true);
  }

  editOwner(o: FlatOwner) {
    this.edit(null);
    this.owner.set(o); this.existing.set(o.user); this.name.set(o.user); this.role.set(o.approved || o.flatAsked ? 'owner' : '');
    const asked = this.allFlats().find(f => f.flatNo.toLowerCase() === o.flatAsked.toLowerCase())?.flatNo;
    this.flats.set(o.approved ? o.flats : asked ? [asked] : []);
  }

  save() {
    return this.run(async () => {
      const name = this.existing() || this.name().trim(), password = this.password();
      const role = this.role();
      if (!role) throw new Error('Choose the role');
      if (this.pending() && role !== 'owner') await this.api.saveOwner(name, [], password, role);
      else if (role === 'owner') {
        if (!this.flats().length) throw new Error('Choose the flat');
        if (this.existing()) await this.api.saveOwner(name, this.flats(), password);
        else await this.api.addOwner({ user: name, password, flats: this.flats(), name: this.fullName().trim(), mobile: this.mobile().trim() });
      }
      else if (this.existing()) await this.api.changeUser(name, password, role);
      else await this.api.addUser(name, password, role);
      this.open.set(false);
      if (this.isMe(name) && password) {   // a new password ends every session, this one included
        await this.store.logout(true);
        await this.router.navigateByUrl('/login');
        return;
      }
      await this.load();
      this.msg.set(`${name} saved.`);
    });
  }

  remove() {
    const name = this.existing(), owner = this.owner();
    if (!confirm(owner && !owner.approved ? `Reject the registration of ${name}?` : `Remove ${name}? They will no longer be able to sign in.`)) return;
    return this.run(async () => {
      await (owner ? this.api.removeOwner(name) : this.api.removeUser(name));
      this.open.set(false);
      await this.load();
      this.msg.set(`${name} removed.`);
    });
  }
  /** Names and what each may do; passwords are never written to a file. */
  csv() {
    downloadCsv('users.csv', [['User', 'Role', 'Flats'], ...this.users().map(u => [u.user, this.label[u.role], '']),
      ...this.owners().map(o => [o.user, o.approved ? 'Flat owner' : 'Waiting for approval', o.approved ? o.flats.join(', ') : o.flatAsked])]);
  }
}
