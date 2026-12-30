export type LedgerType = 'asset' | 'liability' | 'fund' | 'income' | 'expense';

export interface Rec { id: string; rev: number; updatedAt: string; updatedBy: string; deleted?: boolean; }

export interface Ledger extends Rec {
  code: string; name: string; type: LedgerType; group: string;
  isBank?: boolean; isCash?: boolean; isFlatLedger?: boolean; system?: boolean; active: boolean;
}
export interface Flat extends Rec {
  flatNo: string; ownerName: string; tenantName?: string; phone?: string;
  ownerMobile?: string; ownerContact?: string; tenantMobile?: string; tenantContact?: string;
  monthlyMaintenance: number; active: boolean;   // paise
}
export interface PayerMap extends Rec { payerKey: string; ledgerId: string; flatNo?: string; count: number; lastUsed: string; }
export interface Rule extends Rec { pattern: string; direction: 'cr' | 'dr' | 'any'; ledgerId: string; flatNo?: string; priority: number; }
export interface Fd extends Rec {
  bank: string; fdNo: string; principal: number; rate: number; startDate: string; maturityDate: string;
  status: 'active' | 'closed'; ledgerId: string;
}
export interface BankAccount extends Rec { name: string; bankName: string; accountNo: string; ifsc: string; ledgerId: string; }

export interface Attachment { name: string; path: string; type: string; size: number; }
/** A vendor bill waiting for payment. A memo list only: it does not post to the books (expenses are booked when paid). */
export interface VendorContact { name?: string; phone?: string; email?: string; }
export interface Vendor extends Rec { name: string; address?: string; contacts?: VendorContact[]; gstin?: string; notes?: string; }
export interface Invoice extends Rec {
  vendorId?: string;
  vendor: string; date: string; reference: string; narration: string; amount: number;
  status: 'pending' | 'paid'; paidDate?: string; paidNote?: string; paidTxnId?: string;
  attachments: Attachment[];
}

export interface Master {
  schema: 1;
  ledgers: Ledger[]; flats: Flat[]; payerMap: PayerMap[]; rules: Rule[]; fds: Fd[]; bankAccounts: BankAccount[];
  settings: Record<string, string | number>;
  invoices?: Invoice[];
  vendors?: Vendor[];
}

export interface OpeningBal extends Rec { ledgerId: string; flatNo?: string; debit: number; credit: number; }
export interface ImportRec extends Rec {
  fileName: string; fileHash: string; periodFrom?: string; periodTo?: string;
  openingBal?: number; closingBal?: number; totalDr: number; totalCr: number;
  newCount: number; dupCount: number; skippedCount: number; by: string; at: string;
}
export interface BankTxn extends Rec {
  vendorId?: string;
  fp: string; importId: string; date: string; chqNo: string; cod: string;
  reference: string;   // narration exactly as printed on the bank statement (never edited)
  narration: string;   // user's own description; starts as a copy of the reference
  debit: number; credit: number; balance: number;
  ledgerId?: string; flatNo?: string; tagSource?: 'auto' | 'rule' | 'manual';
  splits?: { flatNo: string; amount: number }[];   // one payment shared by several flats (amounts add up to the entry)
  suggestedLedgerId?: string; suggestedFlatNo?: string; confidence?: number; reason?: string;
  status: 'untagged' | 'tagged'; linkedTxnId?: string; payerKey?: string;
}
export interface ManualTxn extends Rec {
  vendorId?: string;
  date: string; narration: string; amount: number; type: 'income' | 'expense';
  mode: 'bank' | 'cash'; ledgerId: string; flatNo?: string;
}
export interface Demand extends Rec { flatNo: string; month: string; amount: number; }

/** Flat arrears (positive) or advance (negative) brought forward, dated, so a flat ledger can be printed. */
export interface FlatDue extends Rec { flatNo: string; date: string; reference: string; narration: string; amount: number; }

export interface FyData {
  schema: 1; fy: string;
  openingBalances: OpeningBal[]; imports: ImportRec[]; bankTxns: BankTxn[]; manualTxns: ManualTxn[]; demands: Demand[]; flatDues: FlatDue[];
}

export interface Line {
  date: string; ledgerId: string; flatNo?: string; dr: number; cr: number;
  ref: 'opening' | 'flatdue' | 'bank' | 'manual' | 'demand'; refId: string;
  reference?: string; narration: string; contraId?: string;
}
