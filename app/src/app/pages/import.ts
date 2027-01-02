import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AppBar } from '../ui';
import { ImportSummary, Store } from '../core/store.service';
import { PdfService } from '../core/pdf.service';
import { ParsedStatement } from '../core/statement-parser';
import { dispDate, money, dispWhen, fyLabelOf } from '../core/utils';

@Component({
  selector: 'app-import',
  imports: [AppBar, RouterLink, FormsModule],
  template: `
    <app-bar title="Upload statement" />
    <div class="page">
      @if (!store.canEdit()) { <div class="banner">Your account has read-only access.</div> }
      @else {
        @if (!parsed() && !done()) {
          <div class="card" style="text-align:center;padding:28px 16px">
            <div style="font-size:44px">📄</div>
            <p>Choose the bank statement PDF.<br><span class="muted">You can upload the same or an overlapping statement again — duplicates are skipped.</span></p>
            <label class="btn block">
              @if (busy()) { <span class="spin"></span> Reading… } @else { Select PDF }
              <input type="file" accept="application/pdf,.pdf" hidden (change)="pick($event)" [disabled]="busy()">
            </label>
          </div>
        }
        @if (error()) { <div class="banner err">{{ error() }}</div> }

        @if (parsed(); as p) {
          <div class="card">
            <h3>{{ fileName() }}</h3>
            <div class="grid2">
              <div><div class="muted">Period</div><b>{{ p.periodFrom ? dd(p.periodFrom) + ' – ' + dd(p.periodTo!) : '—' }}</b></div>
              <div><div class="muted">Rows read</div><b>{{ p.txns.length }}</b></div>
              <div><div class="muted">Total debit</div><b class="out">{{ fmt(sumDr()) }}</b></div>
              <div><div class="muted">Total credit</div><b class="in">{{ fmt(sumCr()) }}</b></div>
            </div>
          </div>
          @if (p.txns.length && !inYear()) {
            <div class="banner err">This statement is not for {{ store.fyLabel() }}, the financial year that is open. Its dates run from {{ dd(outside()[0].date) }} to {{ dd(outside()[outside().length - 1].date) }}. Open that year, then upload it again.</div>
          } @else if (outside().length) {
            <div class="banner">{{ outside().length }} of {{ p.txns.length }} rows are not in {{ store.fyLabel() }} and will not be imported (faded below). Open their year and upload the statement there too.</div>
          }
          @if (p.warnings.length) { @for (w of p.warnings; track w) { <div class="banner err">{{ w }}</div> } }
          @else if (p.txns.length) { <div class="banner ok">Totals match the statement footer ✓</div> }
          @if (rowWarnings().length) {
            <div class="banner">{{ rowWarnings().length }} row(s) need a look:
              @for (w of rowWarnings().slice(0,4); track w) { <div>• {{ w }}</div> }</div>
          }
          <div class="list only-m">
            @for (t of p.txns.slice(0, 6); track $index) {
              <div class="item" style="cursor:default" [style.opacity]="ofYear(t.date) ? 1 : .45"><div class="main"><div class="t">{{ t.narration }}</div><div class="s">{{ dd(t.date) }} · {{ t.cod }}</div></div>
                <div class="amt" [class.in]="t.credit>0" [class.out]="t.debit>0">{{ t.credit ? '+' + fmt(t.credit) : '−' + fmt(t.debit) }}</div></div>
            }
            @if (p.txns.length > 6) { <div class="item muted" style="cursor:default">… and {{ p.txns.length - 6 }} more</div> }
          </div>
          <div class="only-d" style="overflow-x:auto;max-height:420px;overflow-y:auto">
            <table class="tbl">
              <thead><tr><th>Date</th><th>Chq no</th><th>Narration (becomes Reference)</th><th>COD</th><th class="num">Debit</th><th class="num">Credit</th><th class="num">Balance</th></tr></thead>
              <tbody>
                @for (t of p.txns; track $index) {
                  <tr [style.opacity]="ofYear(t.date) ? 1 : .45"><td style="white-space:nowrap">{{ dd(t.date) }}</td><td>{{ t.chqNo }}</td><td style="word-break:break-word">{{ t.narration }}</td><td>{{ t.cod }}</td>
                    <td class="num">{{ t.debit ? fmt(t.debit) : '' }}</td><td class="num">{{ t.credit ? fmt(t.credit) : '' }}</td><td class="num">{{ fmt(t.balance) }}</td></tr>
                }
              </tbody>
            </table>
          </div>
          <label style="display:flex;gap:8px;align-items:center;margin-bottom:12px">
            <input type="checkbox" role="switch" [ngModel]="autoTag()" (ngModelChange)="autoTag.set($event)"> Tag entries automatically when they match earlier tagged entries
          </label>
          <div class="row-btns">
            <button class="btn" style="flex:1" [disabled]="!inYear() || saving()" (click)="confirm()">Import {{ inYear() }} rows</button>
            <button class="btn ghost" (click)="reset()">Cancel</button>
          </div>
        }

        @if (done(); as s) {
          <div class="card">
            <h3>Import complete</h3>
            <div class="grid2">
              <div class="stat"><div class="k">New</div><div class="v in">{{ s.added }}</div></div>
              <div class="stat"><div class="k">Already present</div><div class="v">{{ s.duplicates }}</div></div>
            </div>
            <div class="banner ok" style="margin-top:10px"><b>{{ s.autoTagged }}</b> of {{ s.added }} new entries were tagged automatically from earlier tagging.@if (s.added - s.autoTagged > 0) { <b>{{ s.added - s.autoTagged }}</b> need your review. }</div>
            @if (s.otherYear) { <div class="banner" style="margin-top:10px">{{ s.otherYear }} row(s) fall in another financial year and were skipped. Switch the year in More to import them.</div> }
            @if (s.fileSeen) { <div class="banner" style="margin-top:10px">This exact file had been uploaded before.</div> }
          </div>
          @if (offerOpening()) {
            <div class="banner">No bank opening balance is set. The statement opened at <b>₹{{ fmt(s.opening!) }}</b>.
              <div style="margin-top:8px"><button class="btn small" (click)="setOpening(s.opening!)">Use as bank opening balance</button></div></div>
          }
          <div class="row-btns">
            <a class="btn" style="flex:1" routerLink="/txns" [queryParams]="{ f: 'untagged' }">Review & tag</a>
            <button class="btn ghost" (click)="reset()">Upload another</button>
          </div>
        }
      }

      @if (!parsed()) {
        <h3 style="margin:16px 0 8px;font-size:13px;text-transform:uppercase;letter-spacing:.04em;color:var(--muted)">Past uploads · {{ store.fyLabel() }}</h3>
        <div class="list">
          @for (u of uploads().slice(0, shown()); track u.id) {
            <div class="item" style="cursor:default">
              <div class="main" style="word-break:break-word"><div class="t" style="white-space:normal">{{ u.fileName }}</div>
                <div class="s" style="white-space:normal">{{ when(u.at) }} by {{ u.by }}</div>
                @if (u.periodFrom) { <div class="s">Period {{ dd(u.periodFrom) }} – {{ dd(u.periodTo!) }}</div> }
                <div class="s" style="white-space:normal">Debit ₹{{ fmt(u.totalDr) }} · Credit ₹{{ fmt(u.totalCr) }}</div>
                <div class="s" style="white-space:normal">{{ u.newCount }} added@if (u.dupCount) { · {{ u.dupCount }} already there }@if (u.skippedCount) { · {{ u.skippedCount }} of another year }</div>
              </div>
            </div>
          } @empty { <div class="empty">No statements uploaded in this year yet.</div> }
        </div>
        @if (uploads().length > shown()) {
          <button type="button" class="btn ghost block" (click)="shown.set(shown() + 5)">Show more ({{ uploads().length - shown() }} older)</button>
        }
      }
    </div>
  `,
})
export class ImportPage {
  store = inject(Store);
  private pdf = inject(PdfService);
  fmt = money; dd = dispDate;
  busy = signal(false); error = signal(''); fileName = signal('');
  parsed = signal<ParsedStatement | null>(null); done = signal<ImportSummary | null>(null);
  private hash = '';
  /** The statements uploaded into this year, latest first. */
  uploads = computed(() => (this.store.fy()?.imports ?? []).filter(i => !i.deleted).sort((a, b) => b.at.localeCompare(a.at)));
  /** How many of them are on screen. */
  shown = signal(5);
  when = dispWhen;
  sumDr = computed(() => this.parsed()?.txns.reduce((s, t) => s + t.debit, 0) ?? 0);
  sumCr = computed(() => this.parsed()?.txns.reduce((s, t) => s + t.credit, 0) ?? 0);
  rowWarnings = computed(() => (this.parsed()?.txns ?? []).filter(t => t.warning).map(t => `${dispDate(t.date)} ${t.narration.slice(0, 30)}: ${t.warning}`));
  offerOpening = computed(() => !this.store.fy()!.openingBalances.some(o => !o.deleted && o.ledgerId === 'BANK') && this.done()?.opening !== undefined);

  async pick(ev: Event) {
    const file = (ev.target as HTMLInputElement).files?.[0];
    if (!file) return;
    this.busy.set(true); this.error.set('');
    try {
      const r = await this.pdf.parse(file);
      this.fileName.set(file.name); this.hash = r.fileHash; this.parsed.set(r.statement);
      if (!r.statement.txns.length) this.error.set('No transactions found. Only text-based bank statement PDFs are supported.');
    } catch (e) {
      this.error.set('Could not read this PDF: ' + (e instanceof Error ? e.message : e));
    } finally { this.busy.set(false); (ev.target as HTMLInputElement).value = ''; }
  }
  ofYear = (date: string) => fyLabelOf(date, this.store.cfg().fyStartMonth) === this.store.fyLabel();
  /** Rows of another financial year are never imported; said here before anything is done. */
  outside = computed(() => (this.parsed()?.txns ?? []).filter(t => !this.ofYear(t.date)).sort((a, b) => a.date.localeCompare(b.date)));
  inYear = computed(() => (this.parsed()?.txns.length ?? 0) - this.outside().length);
  autoTag = signal(true); saving = signal(false);
  async confirm() {
    if (this.saving()) return;
    this.saving.set(true);
    const s = this.store.importStatement(this.parsed()!, this.fileName(), this.hash, this.autoTag());
    // not kept: the preview stays, so it can be tried again
    if (await this.store.settled()) { this.parsed.set(null); this.done.set(s); }
    this.saving.set(false);
  }
  setOpening(p: number) { this.store.setOpening('BANK', undefined, p > 0 ? p : 0, p < 0 ? -p : 0); this.done.update(d => ({ ...d!, opening: undefined })); }
  reset() { this.parsed.set(null); this.done.set(null); this.error.set(''); }
}
