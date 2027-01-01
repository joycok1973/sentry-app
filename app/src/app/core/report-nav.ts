import { Injectable, signal, computed } from '@angular/core';

export type ReportTab = 'menu' | 'tb' | 'pl' | 'bs' | 'fo' | 'ledger';
export interface ReportView { tab: ReportTab; upto: string; from: string; lgLedger: string; lgFlat: string; lgFrom: string; lgTo: string; }

/** Where the user is inside Reports, with back / forward history, so drilling down can be undone and the place is kept when an entry is opened. */
@Injectable({ providedIn: 'root' })
export class ReportNav {
  tab = signal<ReportTab>('menu');
  upto = signal(''); from = signal('');
  tbFrom = signal('');   // Trial Balance: '' = balances from the year's start, else what moved from that month
  lgLedger = signal('BANK'); lgFlat = signal(''); lgFrom = signal(''); lgTo = signal('');
  private back = signal<ReportView[]>([]);
  private fwd = signal<ReportView[]>([]);
  canBack = computed(() => this.back().length > 0);
  canForward = computed(() => this.fwd().length > 0);

  private snap(): ReportView {
    return { tab: this.tab(), upto: this.upto(), from: this.from(), lgLedger: this.lgLedger(), lgFlat: this.lgFlat(), lgFrom: this.lgFrom(), lgTo: this.lgTo() };
  }
  private apply(v: ReportView) {
    this.tab.set(v.tab); this.upto.set(v.upto); this.from.set(v.from);
    this.lgLedger.set(v.lgLedger); this.lgFlat.set(v.lgFlat); this.lgFrom.set(v.lgFrom); this.lgTo.set(v.lgTo);
  }

  /** One of the reports on the list; back returns to the list. */
  open(tab: ReportTab) { this.back.update(b => [...b, this.snap()]); this.fwd.set([]); this.tab.set(tab); }
  /** The list of reports, as the Reports button gives it. */
  home() { this.tab.set('menu'); this.back.set([]); this.fwd.set([]); }

  /** Open an account's ledger (optionally one flat and a month range), remembering where we came from. */
  drillLedger(ledger: string, flat = '', from = '', to = '') {
    this.back.update(b => [...b, this.snap()]); this.fwd.set([]);
    this.lgLedger.set(ledger); this.lgFlat.set(flat); this.lgFrom.set(from); this.lgTo.set(to); this.tab.set('ledger');
  }
  /** Months and drill-downs belong to one year; forget them when the year changes. */
  newYear() {
    this.upto.set(''); this.from.set(''); this.tbFrom.set(''); this.lgFrom.set(''); this.lgTo.set(''); this.back.set([]); this.fwd.set([]);
  }
  goBack() {
    const b = this.back(); if (!b.length) return;
    this.fwd.update(f => [...f, this.snap()]); this.apply(b[b.length - 1]); this.back.set(b.slice(0, -1));
  }
  goForward() {
    const f = this.fwd(); if (!f.length) return;
    this.back.update(b => [...b, this.snap()]); this.apply(f[f.length - 1]); this.fwd.set(f.slice(0, -1));
  }
}
