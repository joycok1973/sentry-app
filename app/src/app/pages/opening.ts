import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AppBar } from '../ui';
import { Store } from '../core/store.service';
import { money, paiseToRupees, rupeesToPaise, downloadCsv } from '../core/utils';
import { ShareButtons } from '../core/share-buttons';

@Component({
  selector: 'app-opening',
  imports: [AppBar, FormsModule, ShareButtons],
  template: `
    <app-bar title="Opening balances" [back]="true">
      <button type="button" class="round-btn" (click)="csv()" aria-label="Download CSV" title="Download CSV"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 11l5 5 5-5M5 20h14"/></svg></button>
      <app-share [csv]="shareRows" [heading]="'Opening balances'" />
    </app-bar>
    <div class="page">
      <div class="banner">Balances at the start of <b>{{ store.fyLabel() }}</b> ({{ store.range().from }}). Enter positive amounts as <b>Debit</b> (assets) or <b>Credit</b> (liabilities / funds).
        Any difference goes to the General Fund automatically. Flat dues are entered under More → Pending MMC (Opening).</div>
      <div class="card">
        <table class="tbl"><thead><tr><th>Ledger</th><th class="num">Debit ₹</th><th class="num">Credit ₹</th></tr></thead>
          <tbody>
            @for (l of ledgers(); track l.id) {
              <tr><td>{{ l.name }}</td>
                <td><input class="in" style="min-height:38px;padding:4px 6px;text-align:right" type="number" inputmode="decimal" [disabled]="!store.canEdit()"
                  [ngModel]="val(l.id,'debit')" (ngModelChange)="set(l.id,'debit',$event)"></td>
                <td><input class="in" style="min-height:38px;padding:4px 6px;text-align:right" type="number" inputmode="decimal" [disabled]="!store.canEdit()"
                  [ngModel]="val(l.id,'credit')" (ngModelChange)="set(l.id,'credit',$event)"></td></tr>
            }
          </tbody></table>
      </div>
      <p class="muted">Difference to General Fund: <b>₹{{ fmt(diff()) }}</b></p>
      <button class="btn block" (click)="done()">Done</button>
    </div>
  `,
})
export class Opening {
  shareRows = () => this.csv();
  store = inject(Store);
  private router = inject(Router);
  fmt = money;
  ledgers = computed(() => this.store.master()!.ledgers.filter(l => !l.deleted && l.active && l.type !== 'income' && l.type !== 'expense'
    && l.id !== 'SUSPENSE' && l.id !== 'MAINT_RECV'));
  private tick = signal(0);
  diff = computed(() => {
    this.tick();
    const l = this.store.lines().filter(x => x.ref === 'opening' && x.refId === 'balancing');
    return l.reduce((s, x) => s + x.cr - x.dr, 0);
  });
  val(id: string, k: 'debit' | 'credit') { const o = this.store.openingOf(id); const v = o ? o[k] : 0; return v ? paiseToRupees(v) : null; }
  set(id: string, k: 'debit' | 'credit', v: number | null) {
    const o = this.store.openingOf(id);
    const cur = { debit: o?.debit ?? 0, credit: o?.credit ?? 0 };
    cur[k] = rupeesToPaise(v ?? 0);
    this.store.setOpening(id, undefined, cur.debit, cur.credit);
  }
  done() { this.router.navigateByUrl('/home'); }
  csv() {
    downloadCsv(`opening-balances-${this.store.fyLabel()}.csv`, [['Ledger', 'Debit', 'Credit'],
      ...this.ledgers().map(l => [l.name, this.val(l.id, 'debit')?.toFixed(2) ?? '', this.val(l.id, 'credit')?.toFixed(2) ?? ''])]);
  }
}
