import { Component, Input, inject, signal } from '@angular/core';
import { Rows } from './csv-table';
import { screenImage } from './screen-image';
import { tablePdf } from './table-pdf';
import { Store } from './store.service';
import { captureCsv } from './utils';

/**
 * The PDF, Share and Copy buttons of a header; they follow its CSV download. PDF and Share give a PDF holding the same
 * rows as the CSV; Copy gives a picture of the screen itself.
 */
@Component({
  selector: 'app-share',
  styles: ':host { display: contents; }',
  template: `
    @if (csv) { <button type="button" class="round-btn" (click)="pdf()" aria-label="Download PDF" title="Download PDF"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h8l4 4v4M6 3v8M14 3v4h4"/><svg:text x="12" y="20" text-anchor="middle" style="font: 700 8px system-ui, sans-serif; fill: currentColor; stroke: none">PDF</svg:text></svg></button> }
    <button type="button" class="round-btn" (click)="share()" aria-label="Share" title="Share"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.6 10.6l6.8-4M8.6 13.4l6.8 4M9 12a3 3 0 11-6 0 3 3 0 016 0zM21 5a3 3 0 11-6 0 3 3 0 016 0zM21 19a3 3 0 11-6 0 3 3 0 016 0z"/></svg></button>
    <button type="button" class="round-btn" (click)="copy()" aria-label="Copy" [title]="copied() ? 'Copied' : 'Copy'"><svg viewBox="0 0 24 24" aria-hidden="true">@if (copied()) { <svg:path d="M5 13l4 4L19 7"/> } @else { <svg:path d="M9 9h10v11H9zM5 15V4h10"/> }</svg></button>
  `,
})
export class ShareButtons {
  /** The screen's download action; what it would write is what gets shared. */
  @Input() csv?: () => unknown;
  @Input() heading = '';
  /** The dates the report covers, shown under its title in the PDF. */
  @Input() period = '';
  /** A screen's own message, used instead of the CSV. */
  @Input() text?: () => string;

  private store = inject(Store);
  copied = signal(false);
  private busy = false;

  /** The PDF is handed to the device's share list (WhatsApp, email ...), on a computer as on a phone. */
  async share() {
    await this.once(async () => {
      const file = await this.pdfFile();
      if (navigator.canShare?.({ files: [file] })) {
        try { await navigator.share({ files: [file], title: `${this.title()}: ${this.heading}`, ...(this.text && { text: this.text() }) }); return; }
        catch (e) { if ((e as Error).name === 'AbortError') return; }   // closed without choosing
      }
      // no share list here (an older browser, or a page without HTTPS): save the PDF instead
      save(file);
      alert('This browser cannot share from here, so the PDF was saved to Downloads. Attach it in WhatsApp or email.');
    });
  }

  async pdf() {
    await this.once(async () => save(await this.pdfFile()));
  }

  private async pdfFile() {
    const rows = await this.rows();
    if (!rows?.length) throw new Error('There is nothing to put in a PDF yet');
    return new File([await tablePdf(this.title(), this.heading, rows, this.period)], this.fileName('pdf'), { type: 'application/pdf' });
  }

  async copy() {
    await this.once(async () => {
      const image = this.image();
      image.catch(() => {});   // reported below
      try {
        // the picture is handed over while still being made, so the browser still counts this as the user's click
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': image })]);
        this.copied.set(true);
        setTimeout(() => this.copied.set(false), 2000);
      } catch {   // an older browser, or a page without HTTPS
        save(new File([await image], this.fileName(), { type: 'image/png' }));
        alert('This browser cannot copy pictures, so it was saved to Downloads instead.');
      }
    });
  }

  private async once(work: () => Promise<void>) {
    if (this.busy) return;
    this.busy = true;
    try { await work(); }
    catch (e) { alert(e instanceof Error ? e.message : 'Could not do that'); }
    finally { this.busy = false; }
  }
  private title() { return this.store.cfg().appTitle; }
  private fileName(type = 'png') { return `${this.heading.replace(/[^\w-]+/g, '-').toLowerCase() || 'table'}.${type}`; }
  private async rows(): Promise<Rows | undefined> { return this.csv && captureCsv(this.csv); }
  private image(): Promise<Blob> { return screenImage(this.title(), this.heading); }
}

function save(file: File) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = file.name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
