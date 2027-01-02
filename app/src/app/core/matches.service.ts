import { Injectable, inject, signal } from '@angular/core';
import { ApiService } from './api.service';
import { BillMatch } from './reconcile';

/** The bill matches of the signed-in association. Read when a screen that needs them opens, and after each change. */
@Injectable({ providedIn: 'root' })
export class Matches {
  private api = inject(ApiService);
  all = signal<BillMatch[]>([]);

  async load() { this.all.set(await this.api.billMatches().catch(() => this.all())); }

  /** Replaces the matches of one flat. */
  async save(flat: string, matches: BillMatch[]) {
    await this.api.saveBillMatches(flat, matches);
    await this.load();
  }
}
