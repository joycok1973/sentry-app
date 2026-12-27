export type LedgerType = 'asset' | 'liability' | 'fund' | 'income' | 'expense';

export interface Rec { id: string; rev: number; updatedAt: string; updatedBy: string; deleted?: boolean; }

export interface Ledger extends Rec {
  code: string; name: string; type: LedgerType; group: string;
  isBank?: boolean; isCash?: boolean; isFlatLedger?: boolean; system?: boolean; active: boolean;
}
export interface Flat extends Rec {
  flatNo: string; ownerName: string; tenantName?: string; phone?: string;
  monthlyMaintenance: number; active: boolean;   // paise
}
export interface PayerMap extends Rec { payerKey: string; ledgerId: string; flatNo?: string; count: number; lastUsed: string; }
export interface Rule extends Rec { pattern: string; direction: 'cr' | 'dr' | 'any'; ledgerId: string; flatNo?: string; priority: number; }
export interface Fd extends Rec {
  bank: string; fdNo: string; principal: number; rate: number; startDate: string; maturityDate: string;
  status: 'active' | 'closed'; ledgerId: string;
}
export interface BankAccount extends Rec { name: string; bankName: string; accountNo: string; ifsc: string; ledgerId: string; }

export interface Master {
  schema: 1;
  ledgers: Ledger[]; flats: Flat[]; payerMap: PayerMap[]; rules: Rule[]; fds: Fd[]; bankAccounts: BankAccount[];
  settings: Record<string, string | number>;
}

export interface OpeningBal extends Rec { ledgerId: string; flatNo?: string; debit: number; credit: number; }
export interface ImportRec extends Rec {
  fileName: string; fileHash: string; periodFrom?: string; periodTo?: string;
  openingBal?: number; closingBal?: number; totalDr: number; totalCr: number;
  newCount: number; dupCount: number; skippedCount: number; by: string; at: string;
}
export interface BankTxn extends Rec {
  fp: string; importId: string; date: string; chqNo: string; narration: string; cod: string;
  debit: number; credit: number; balance: number;
  ledgerId?: string; flatNo?: string; tagSource?: 'auto' | 'rule' | 'manual';
  suggestedLedgerId?: string; suggestedFlatNo?: string; confidence?: number; reason?: string;
  status: 'untagged' | 'tagged'; linkedTxnId?: string; payerKey?: string;
}
export interface ManualTxn extends Rec {
  date: string; narration: string; amount: number; type: 'income' | 'expense';
  mode: 'bank' | 'cash'; ledgerId: string; flatNo?: string;
}
export interface Demand extends Rec { flatNo: string; month: string; amount: number; }

export interface FyData {
  schema: 1; fy: string;
  openingBalances: OpeningBal[]; imports: ImportRec[]; bankTxns: BankTxn[]; manualTxns: ManualTxn[]; demands: Demand[];
}

export interface Line {
  date: string; ledgerId: string; flatNo?: string; dr: number; cr: number;
  ref: 'opening' | 'bank' | 'manual' | 'demand'; refId: string; narration: string;
}
