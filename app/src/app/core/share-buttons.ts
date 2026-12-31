import { Component, Input, inject, signal } from '@angular/core';
import { csvText, Rows } from './csv-table';
import { screenImage } from './screen-image';
import { Store } from './store.service';
import { captureCsv } from './utils';

/**
 * The Share and Copy buttons of a header. The picture is of the screen itself; a chat message is written from the rows of
 * the screen's CSV download, unless the screen gives its own text.
 */
@Component({
  selector: 'app-share',
  styles: ':host { display: contents; }',
  template: `
    <button type="button" class="round-btn" (click)="share()" aria-label="Share" title="Share"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.6 10.6l6.8-4M8.6 13.4l6.8 4M9 12a3 3 0 11-6 0 3 3 0 016 0zM21 5a3 3 0 11-6 0 3 3 0 016 0zM21 19a3 3 0 11-6 0 3 3 0 016 0z"/></svg></button>
    <button type="button" class="round-btn" (click)="copy()" aria-label="Copy" [title]="copied() ? 'Copied' : 'Copy'"><svg viewBox="0 0 24 24" aria-hidden="true">@if (copied()) { <svg:path d="M5 13l4 4L19 7"/> } @else { <svg:path d="M9 9h10v11H9zM5 15V4h10"/> }</svg></button>
  `,
})
export class ShareButtons {
  /** The screen's download action; what it would write is what gets shared. */
  @Input() csv?: () => unknown;
  @Input() heading = '';
  /** A screen's own message, used instead of the CSV. */
  @Input() text?: () => string;

  private store = inject(Store);
  copied = signal(false);
  private busy = false;

  /** A phone or tablet hands a picture to its share list; a computer opens WhatsApp with text typed in (a link cannot carry a picture). */
  async share() {
    if (!handheld()) {
      // without its own text the rows are read first; WhatsApp is opened at once when there is nothing to wait for
      const text = this.text ? this.text() : await this.rows().then(r => r && csvText(this.title(), this.heading, r));
      if (text) window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
      return;
    }
    await this.once(async () => {
      const file = new File([await this.image()], this.fileName(), { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) {
        try { await navigator.share({ files: [file], title: `${this.title()}: ${this.heading}` }); return; }
        catch (e) { if ((e as Error).name === 'AbortError') return; }   // closed without choosing
      }
      // no share list here (an older browser, or a page without HTTPS): save the picture instead
      save(file);
      alert('This device cannot share from here, so the picture was saved to Downloads. Attach it in WhatsApp or email.');
    });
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
  private fileName() { return `${this.heading.replace(/[^\w-]+/g, '-').toLowerCase() || 'table'}.png`; }
  private async rows(): Promise<Rows | undefined> { return this.csv && captureCsv(this.csv); }
  private image(): Promise<Blob> { return screenImage(this.title(), this.heading); }
}

/** Phones and tablets; an iPad calls itself a Mac but has a touch screen. */
function handheld() {
  const ua = navigator.userAgent;
  return !!(navigator as { userAgentData?: { mobile?: boolean } }).userAgentData?.mobile
    || /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

function save(file: File) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = file.name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
