import { Injectable } from '@angular/core';

export interface AppConfig {
  tenantName: string; appTitle: string; fyStartMonth: number;
}

/** What is used before anyone signs in; the signed-in association's own values replace it. */
const DEFAULTS: AppConfig = { tenantName: 'Accounts', appTitle: 'Sentry App', fyStartMonth: 4 };
/** Monthly maintenance (₹) offered for a new flat until the association sets its own. */
export const DEFAULT_MAINTENANCE = 3750;

@Injectable({ providedIn: 'root' })
export class ConfigService {
  cfg: AppConfig = { ...DEFAULTS };

  setNames(appTitle: string, tenantName: string) {
    this.cfg = { ...this.cfg, appTitle, tenantName };
    document.title = appTitle;
  }
  /** The month the association's financial year begins. Chosen when it was created. */
  setStartMonth(month: number) { this.cfg = { ...this.cfg, fyStartMonth: month || DEFAULTS.fyStartMonth }; }
}
