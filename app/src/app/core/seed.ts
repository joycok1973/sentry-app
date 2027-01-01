import { Ledger, LedgerType, Master, Rule } from './models';

const stamp = { rev: 1, updatedAt: '2000-01-01T00:00:00.000Z', updatedBy: 'system' };

function L(code: string, name: string, type: LedgerType, group: string, extra: Partial<Ledger> = {}): Ledger {
  return { id: code, code, name, type, group, active: true, ...stamp, ...extra };
}

/** Starter chart of accounts for an apartment association. Fully editable in the app. */
export const STARTER_LEDGERS: Ledger[] = [
  L('BANK', 'Bank Account', 'asset', 'Bank & Cash', { isBank: true, system: true }),
  L('CASH', 'Petty Cash', 'asset', 'Bank & Cash', { isCash: true, system: true }),
  L('MAINT_RECV', 'MMC Receivable (Flats)', 'asset', 'Receivables', { isFlatLedger: true, system: true }),
  L('INT_RECV', 'Interest Accrued on FDs', 'asset', 'Receivables'),
  L('TDS_RECV', 'TDS Receivable', 'asset', 'Receivables'),
  L('SUSPENSE', 'Suspense (Untagged)', 'asset', 'Other Assets', { system: true }),
  L('OUT_EXP', 'Outstanding Expenses', 'liability', 'Current Liabilities'),
  L('AP_SUPPLIERS', 'Supplier Payables', 'liability', 'Current Liabilities', { party: 'payable' }),
  L('AR_OTHERS', 'Other Receivables', 'asset', 'Receivables', { party: 'receivable' }),
  L('FUND', 'General Fund (Accumulated Surplus)', 'fund', 'Funds', { system: true }),
  L('SINKING', 'Sinking / Corpus Fund', 'fund', 'Funds'),
  L('MAINT_INC', 'MMC (Maintenance Charges)', 'income', 'Income', { system: true }),
  L('GUEST_INC', 'Guest House Income', 'income', 'Income'),
  L('LIFT_INC', 'Lift Usage Charges', 'income', 'Income'),
  L('FD_INT', 'Interest on Fixed Deposits', 'income', 'Income'),
  L('BANK_INT', 'Bank Interest', 'income', 'Income'),
  L('OTHER_INC', 'Other Income', 'income', 'Income'),
  L('KSEB', 'KSEB (Electricity)', 'expense', 'Expenses'),
  L('KWA', 'KWA (Water Authority)', 'expense', 'Expenses'),
  L('WTP', 'WTP', 'expense', 'Expenses'),
  L('STP', 'STP', 'expense', 'Expenses'),
  L('DIESEL', 'Diesel', 'expense', 'Expenses'),
  L('LIFT_AMC', 'Lift AMC', 'expense', 'Expenses'),
  L('SALARY', 'Salary', 'expense', 'Expenses'),
  L('REPAIRS', 'Repairs', 'expense', 'Expenses'),
  L('STATIONERY', 'Printing & Stationery', 'expense', 'Expenses'),
  L('FESTIVAL', 'Festival Allowance', 'expense', 'Expenses'),
  L('MOBILE', 'Mobile Charges', 'expense', 'Expenses'),
  L('GENERAL', 'General Expense', 'expense', 'Expenses'),
  L('BANK_CH', 'Bank Charges', 'expense', 'Expenses'),
];

function R(id: string, pattern: string, direction: Rule['direction'], ledgerId: string, priority: number): Rule {
  return { id, pattern, direction, ledgerId, priority, ...stamp };
}

export const STARTER_RULES: Rule[] = [
  R('r-charges', 'CHARGES FOR PORD', 'dr', 'BANK_CH', 10),
  R('r-guest', 'GUEST ROO|GUEST HOUSE', 'cr', 'GUEST_INC', 10),
  R('r-kseb', 'EXECUTIVE ENGINEER|KSEB|ELECTRICITY', 'dr', 'KSEB', 10),
  R('r-kwa', '\\bKWA\\b|WATER AUTHORITY', 'dr', 'KWA', 10),
  R('r-diesel', 'DIESEL', 'dr', 'DIESEL', 10),
  R('r-lift', 'LIFT', 'dr', 'LIFT_AMC', 20),
  R('r-maint', 'MAINT|\\bMMC\\b|\\bS C\\b|ASSET|\\bFLAT\\s*\\d', 'cr', 'MAINT_RECV', 20),
  R('r-tocash', '^TO CASH', 'dr', 'CASH', 30),
  R('r-bycash', '^BY CASH', 'cr', 'CASH', 30),
];

export function newMaster(bankName: string, accountNo: string, ifsc: string, flats: Master['flats'] = []): Master {
  return {
    schema: 1,
    ledgers: structuredClone(STARTER_LEDGERS),
    flats, payerMap: [], rules: structuredClone(STARTER_RULES), fds: [],
    bankAccounts: [{ id: 'bank1', name: bankName || 'Bank', bankName, accountNo, ifsc, ledgerId: 'BANK', ...stamp }],
    settings: {}, invoices: [], vendors: [],
  };
}

export const newFy = (fy: string) => ({
  schema: 1 as const, fy, openingBalances: [], imports: [], bankTxns: [], manualTxns: [], demands: [], flatDues: [],
});
