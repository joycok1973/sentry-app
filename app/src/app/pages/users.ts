import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AppBar, Sheet } from '../ui';
import { ApiService, Role } from '../core/api.service';
import { Store } from '../core/store.service';
import { downloadCsv } from '../core/utils';
import { ShareButtons } from '../core/share-buttons';

interface Row { user: string; role: Role; }
const LABEL: Record<Role, string> = { admin: 'Admin', write: 'Editor', read: 'Viewer' };

/** Add, change and remove the people of this association. Admins only. */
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
      <div class="list">
        @for (u of users(); track u.user) {
          <div class="item" (click)="edit(u)">
            <div class="main"><div class="t">{{ u.user }} @if (isMe(u.user)) { <span class="muted">· you</span> }</div><div class="s">{{ label[u.role] }}</div></div>›
          </div>
        }
      </div>
    </div>

    @if (open()) {
      <app-sheet (closed)="open.set(false)">
        <h2 style="font-size:17px;margin-bottom:12px">{{ existing() ? 'Edit' : 'Add' }} user</h2>
        <label class="f">Username<input autocomplete="off" autocapitalize="off" [disabled]="!!existing()" [ngModel]="name()" (ngModelChange)="name.set($event)"></label>
        <label class="f">{{ existing() ? 'New password (leave blank to keep)' : 'Password' }}<input type="password" autocomplete="new-password" [ngModel]="password()" (ngModelChange)="password.set($event)"></label>
        <label class="f">Role
          <select [ngModel]="role()" (ngModelChange)="role.set($event)" [disabled]="isMe(existing())">
            <option value="admin">Admin: books and users</option>
            <option value="write">Editor: books</option>
            <option value="read">Viewer: read only</option>
          </select>
        </label>
        @if (error()) { <div class="banner err">{{ error() }}</div> }
        <button class="btn block" [disabled]="busy()" (click)="save()">Save</button>
        @if (existing() && !isMe(existing())) {
          <button class="btn ghost block" style="margin-top:10px" [disabled]="busy()" (click)="remove()">Remove user</button>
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
  name = signal(''); password = signal(''); role = signal<Role>('write');

  constructor() { this.run(() => this.load()); }

  isMe = (user: string) => !!user && user.toLowerCase() === this.store.user().toLowerCase();
  private async load() { this.users.set(await this.api.users()); }

  private async run(work: () => Promise<void>) {
    this.error.set(''); this.busy.set(true);
    try { await work(); }
    catch (e) { this.error.set(e instanceof Error ? e.message : 'Failed'); }
    finally { this.busy.set(false); }
  }

  edit(u: Row | null) {
    this.error.set(''); this.msg.set('');
    this.existing.set(u?.user ?? ''); this.name.set(u?.user ?? ''); this.password.set(''); this.role.set(u?.role ?? 'write');
    this.open.set(true);
  }

  save() {
    return this.run(async () => {
      const name = this.existing() || this.name().trim(), password = this.password();
      if (this.existing()) await this.api.changeUser(name, password, this.role());
      else await this.api.addUser(name, password, this.role());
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
    const name = this.existing();
    if (!confirm(`Remove ${name}? They will no longer be able to sign in.`)) return;
    return this.run(async () => {
      await this.api.removeUser(name);
      this.open.set(false);
      await this.load();
      this.msg.set(`${name} removed.`);
    });
  }
  /** Names and what each may do; passwords are never written to a file. */
  csv() {
    downloadCsv('users.csv', [['User', 'Role'], ...this.users().map(u => [u.user, this.label[u.role]])]);
  }
}
