import { Component, inject, signal } from '@angular/core';
import { AppBar } from '../ui';
import { ApiService } from '../core/api.service';
import { Store } from '../core/store.service';

/** Download the books as one file, or put them back from such a file. Admins only. */
@Component({
  selector: 'app-backup',
  imports: [AppBar],
  template: `
    <app-bar title="Backup and restore" [back]="true" />
    <div class="page">
      @if (error()) { <div class="banner err">{{ error() }}</div> }
      @if (msg()) { <div class="banner ok">{{ msg() }}</div> }
      <div class="card">
        <h3>Books backup</h3>
        <p class="muted">Saves all years, flats, account heads, settings and invoice files to one file on this device. Users and passwords are not included.</p>
        <button class="btn block" [disabled]="busy()" (click)="take()">Download backup</button>
      </div>
      <div class="card">
        <h3>SQL Server backup (.bak)</h3>
        <p class="muted">The whole database of this association, including history, users and their passwords. Restore it with SQL Server Management Studio. Keep it private.</p>
        <button class="btn ghost block" [disabled]="busy()" (click)="takeSql()">Download .bak</button>
      </div>
      <div class="card">
        <h3>Restore from a backup</h3>
        <p class="muted">Replaces the books with those in the file. Anything entered after the backup was taken is removed. A copy of the current books is downloaded first.</p>
        <input type="file" accept=".json,application/json" [disabled]="busy()" (change)="restore($event)">
      </div>
      @if (busy()) { <p class="muted">Working…</p> }
    </div>
  `,
})
export class BackupPage {
  private api = inject(ApiService);
  private store = inject(Store);
  busy = signal(false); error = signal(''); msg = signal('');

  private async run(work: () => Promise<void>) {
    this.error.set(''); this.msg.set(''); this.busy.set(true);
    try { await work(); }
    catch (e) { this.error.set(e instanceof Error ? e.message : 'Failed'); }
    finally { this.busy.set(false); }
  }

  private async download(label: string, ext = 'json', blob?: Blob) {
    blob ??= await this.api.backup();
    const stamp = new Date().toLocaleString('sv-SE').replace(/[: ]/g, '-');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = `${label}-${stamp}.${ext}`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  take() { return this.run(async () => { await this.download('backup'); this.msg.set('Backup downloaded. Keep it somewhere safe.'); }); }

  takeSql() {
    return this.run(async () => {
      await this.download(this.store.cfg().tenantName || 'database', 'bak', await this.api.sqlBackup());
      this.msg.set('SQL Server backup downloaded.');
    });
  }

  async restore(ev: Event) {
    const input = ev.target as HTMLInputElement, file = input.files?.[0];
    input.value = '';   // so the same file can be picked again
    if (!file || !confirm(`Restore ${file.name}? The current books will be replaced.`)) return;
    await this.run(async () => {
      const text = await file.text();
      await this.download('before-restore');
      await this.api.restore(text);
      await this.store.refresh(true, false);
      this.msg.set('Books restored from the backup.');
    });
  }
}
