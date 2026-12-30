import { Injectable } from '@angular/core';

export interface AppConfig {
  tenantName: string; appTitle: string; repo: string; branch: string;
  fyStartMonth: number; currency: string; defaultMaintenance: number;
}

const DEFAULTS: AppConfig = {
  tenantName: 'Accounts', appTitle: 'Apartment Accounts', repo: '', branch: 'main',
  fyStartMonth: 4, currency: 'INR', defaultMaintenance: 3750,
};

/** Reads the non-secret hard-coded values from public/app-config.txt (key=value lines). */
@Injectable({ providedIn: 'root' })
export class ConfigService {
  cfg: AppConfig = { ...DEFAULTS };

  async load() {
    try {
      const res = await fetch('app-config.txt', { cache: 'no-cache' });
      if (!res.ok) return;
      const kv: Record<string, string> = {};
      for (const line of (await res.text()).split(/\r?\n/)) {
        const t = line.trim();
        if (!t || t.startsWith('#')) continue;
        const i = t.indexOf('=');
        if (i > 0) kv[t.slice(0, i).trim()] = t.slice(i + 1).trim();
      }
      this.cfg = {
        ...DEFAULTS, ...kv,
        fyStartMonth: +(kv['fyStartMonth'] ?? DEFAULTS.fyStartMonth),
        defaultMaintenance: +(kv['defaultMaintenance'] ?? DEFAULTS.defaultMaintenance),
      } as AppConfig;
    } catch { /* keep defaults */ }
    // names set on the Association screen, remembered so the sign-in screen shows them too
    try { const n = JSON.parse(localStorage.getItem(this.namesKey()) ?? 'null'); if (n) this.cfg = { ...this.cfg, ...n }; } catch { /* ignore */ }
  }

  /** The books' own names replace the ones in app-config.txt. */
  setNames(appTitle: string, tenantName: string) {
    this.cfg = { ...this.cfg, appTitle, tenantName };
    document.title = appTitle;
    try { localStorage.setItem(this.namesKey(), JSON.stringify({ appTitle, tenantName })); } catch { /* storage blocked */ }
  }
  private namesKey() { return `names:${this.cfg.repo}`; }
}
