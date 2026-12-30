import { Injectable, signal } from '@angular/core';

/** 'wait' covers the screen until the server answers; 'save' only shows a note, so typing can carry on. */
export type BusyKind = 'wait' | 'save';
const DELAY = 300;   // quick answers show nothing, so the screen does not flicker

@Injectable({ providedIn: 'root' })
export class Busy {
  readonly shown = { wait: signal(false), save: signal(false) };
  private running = { wait: 0, save: 0 };
  private timer: Partial<Record<BusyKind, ReturnType<typeof setTimeout>>> = {};

  async during<T>(kind: BusyKind, work: () => Promise<T>): Promise<T> {
    if (this.running[kind]++ === 0) this.later(kind, true, DELAY);
    try { return await work(); }
    // a short pause before hiding, so calls made one after another look like one wait
    finally { if (--this.running[kind] === 0) this.later(kind, false, 100); }
  }

  private later(kind: BusyKind, show: boolean, ms: number) {
    clearTimeout(this.timer[kind]);
    this.timer[kind] = setTimeout(() => this.shown[kind].set(show), ms);
  }
}
