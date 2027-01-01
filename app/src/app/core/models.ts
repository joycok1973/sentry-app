export type LedgerType = 'asset' | 'liability' | 'fund' | 'income' | 'expense';

export type Side = 'receivable' | 'payable';

export interface Rec { id: string; rev: number; updatedAt: string; updatedBy: string; deleted?: boolean; }

export interface Ledger extends Rec {
  code: string; name: string; type: LedgerType; group: string;
  isBank?: boolean; isCash?: boolean; isFlatLedger?: boolean; system?: boolean; active: boolean;
  /** Set on an account whose balance is kept party by party. */
  party?: Side;
  /** Which parties to offer for it: "type:receivable", "type:payable" or "sub:Shop"; everyone when not set. */
  shows?: string;
}
export interface Flat extends Rec {
  flatNo: string; ownerName: string; tenantName?: string; phone?: string;
  ownerMobile?: string; ownerContact?: string; tenantMobile?: string; tenantContact?: string;
  monthlyMaintenance: number; active: boolean;   // paise
  /** Owner, tenant and others. The owner and tenant fields above are copied from here for reports. */
  contacts?: VendorContact[]; address?: string; gstin?: string; notes?: string;
}
export interface PayerMap extends Rec { payerKey: string; ledgerId: string; flatNo?: string; count: number; lastUsed: string; }
export interface Rule extends Rec { pattern: string; direction: 'cr' | 'dr' | 'any'; ledgerId: string; flatNo?: string; priority: number; }
export interface Fd extends Rec {
  /** Left out for a fixed deposit; a recurring one has a monthly instalment and no principal. */
  kind?: 'rd'; instalment?: number;
  bank: string; fdNo: string; principal: number; rate: number; startDate: string; maturityDate: string;
  status: 'active' | 'closed'; ledgerId: string;
  /** As on the FD receipt; left out, the screen shows an estimate. */
  maturityAmount?: number;
}
export interface BankAccount extends Rec { name: string; bankName: string; accountNo: string; ifsc: string; ledgerId: string; }

export interface Attachment { name: string; path: string; type: string; size: number; }
export type ContactRole = 'owner' | 'tenant' | 'other';
export interface VendorContact { name?: string; role?: ContactRole; phone?: string; phone2?: string; email?: string; }
/** A party other than a flat. Flats are parties too, but keep their own list. */
export interface Vendor extends Rec { type?: Side; subType?: string; name: string; address?: string; contacts?: VendorContact[]; gstin?: string; notes?: string; }
/**
 * A receivable or payable bill. With an account and a head it is posted to the books: a head of General Fund marks a
 * bill owed from before, which is not income or expense again. Invoices entered before this have neither: a memo only.
 */
export interface Invoice extends Rec {
  kind?: Side; accountId?: string; headId?: string; flatNo?: string;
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

export interface OpeningBal extends Rec { ledgerId: string; flatNo?: string; vendorId?: string; debit: number; credit: number; }
export interface ImportRec extends Rec {
  fileName: string; fileHash: string; periodFrom?: string; periodTo?: string;
  openingBal?: number; closingBal?: number; totalDr: number; totalCr: number;
  newCount: number; dupCount: number; skippedCount: number; by: string; at: string;
  bankLedgerId?: string;   // the bank account the statement belongs to; absent on older records = the first one
}
export interface BankTxn extends Rec {
  vendorId?: string;
  bankLedgerId?: string;   // the bank account it went through; absent on older records = the first one
  fp: string; importId: string; date: string; chqNo: string; cod: string;
  reference: string;   // narration exactly as printed on the bank statement (never edited)
  narration: string;   // user's own description; starts as a copy of the reference
  debit: number; credit: number; balance: number;
  ledgerId?: string; flatNo?: string; tagSource?: 'auto' | 'rule' | 'manual';
  splits?: Split[];   // one payment shared by several parties (amounts add up to the entry)
  suggestedLedgerId?: string; suggestedFlatNo?: string; confidence?: number; reason?: string;
  status: 'untagged' | 'tagged'; linkedTxnId?: string; payerKey?: string;
}
export interface ManualTxn extends Rec {
  vendorId?: string;
  bankLedgerId?: string;   // for bank entries only, as on BankTxn
  date: string; narration: string; amount: number; type: 'income' | 'expense';
  mode: 'bank' | 'cash'; ledgerId: string; flatNo?: string;
  splits?: Split[];
}
/** One party's share of an entry: a flat, or another party. */
export interface Split { flatNo?: string; vendorId?: string; amount: number; }
export interface Demand extends Rec { flatNo: string; month: string; amount: number; }

/** Flat arrears (positive) or advance (negative) brought forward, dated, so a flat ledger can be printed. */
export interface FlatDue extends Rec { flatNo: string; date: string; reference: string; narration: string; amount: number; }

export interface FyData {
  schema: 1; fy: string;
  openingBalances: OpeningBal[]; imports: ImportRec[]; bankTxns: BankTxn[]; manualTxns: ManualTxn[]; demands: Demand[]; flatDues: FlatDue[];
}

export interface Line {
  date: string; ledgerId: string; flatNo?: string; vendorId?: string; dr: number; cr: number;
  ref: 'opening' | 'flatdue' | 'bank' | 'manual' | 'demand' | 'bill'; refId: string;
  reference?: string; narration: string; contraId?: string;
}
