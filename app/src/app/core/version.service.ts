import { Injectable, inject, signal } from '@angular/core';
import { SwUpdate } from '@angular/service-worker';
import { APP_VERSION } from '../version';

/** True when `latest` is a later release than `current` (numbers compared part by part). */
export function isNewer(latest: string, current: string): boolean {
  const a = latest.split('.').map(Number), b = current.split('.').map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] || 0) - (b[i] || 0);
    if (d) return d > 0;
  }
  return false;
}

/** Stops an old copy of the app from being used once a newer one has been deployed. */
@Injectable({ providedIn: 'root' })
export class VersionService {
  private sw = inject(SwUpdate);
  readonly latest = signal('');   // set only when this copy is out of date

  /** Resolves true when out of date. Offline, or with no version file, the app stays usable. */
  async outdated(): Promise<boolean> {
    if (APP_VERSION.endsWith('-dev')) return false;
    try {
      // ngsw-bypass: ask the server, not the offline cache
      const res = await fetch(`version.json?ngsw-bypass&t=${Date.now()}`, { cache: 'no-store', signal: AbortSignal.timeout(5000) });
      if (res.ok) {
        const { version } = await res.json() as { version: string };
        if (isNewer(version, APP_VERSION)) this.latest.set(version);
      }
    } catch { /* offline */ }
    return !!this.latest();
  }

  /** Downloads the new version before reloading; a plain reload would reopen the cached one. */
  async update() {
    try {   // drop the saved copy of the screens altogether, so the reload comes from the server
      for (const r of await navigator.serviceWorker?.getRegistrations() ?? []) await r.unregister();
      for (const k of await caches.keys()) await caches.delete(k);
    } catch { /* reload anyway */ }
    location.reload();
  }
}
