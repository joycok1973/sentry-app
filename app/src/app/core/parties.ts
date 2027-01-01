import { Flat, Invoice, Ledger, Line, Side, Vendor, VendorContact } from './models';

/**
 * What is owed to and by each party. A party is a supplier or customer ("v:id") or a flat ("f:flatNo").
 * MMC is not part of this: flats' maintenance dues are on the Flats Due report.
 */
export interface Money { vendorId?: string; flatNo?: string; ledgerId?: string; date: string; amount: number; out: boolean; text: string; mode: 'Bank' | 'Cash'; }
export interface PartyLine { key: string; side: Side; date: string; text: string; bill: number; paid: number; account?: string; }
export interface Balance { bill: number; paid: number; balance: number; }

export const partyKey = (x: { vendorId?: string; flatNo?: string }) => x.vendorId ? 'v:' + x.vendorId : x.flatNo ? 'f:' + x.flatNo : '';
export const posted = (b: Invoice) => !!b.accountId && !!b.headId;
export const sideOf = (b: Invoice): Side => b.kind ?? 'payable';

/** Parties saved before types became receivable and payable said supplier, customer or both. */
export const typeOf = (v: Vendor): Side => v.type === 'receivable' || ['customer', 'both'].includes(v.type as string) ? 'receivable' : 'payable';
export const subTypeOf = (v: Vendor) => v.subType || 'Other';
/** An account that is kept party by party: a receivable or payable one, or MMC. */
export const needsParty = (l?: Ledger) => !!l && (!!l.party || !!l.isFlatLedger);
/** Which parties an account offers. MMC is worked out flat by flat, so it only ever offers flats. */
export const showsOf = (l?: Ledger) => l?.isFlatLedger ? 'sub:Flat' : l?.shows ?? '';
export const allows = (rule: string, type: Side, subType: string) => !rule || rule === 'type:' + type || rule === 'sub:' + subType;

/** Whether an account offers this party ("v:id" or "f:flatNo"). */
export function offersKey(ledger: Ledger | undefined, key: string, vendors: Vendor[]) {
  const v = vendors.find(x => 'v:' + x.id === key);
  return allows(showsOf(ledger), v ? typeOf(v) : 'receivable', v ? subTypeOf(v) : 'Flat');
}

/** A flat's contacts; one saved before contacts only has its owner and tenant fields. */
export function flatContacts(f: Flat): VendorContact[] {
  if (f.contacts?.length) return f.contacts;
  const of = (role: 'owner' | 'tenant', name?: string, phone?: string, phone2?: string): VendorContact[] =>
    name || phone || phone2 ? [{ role, name: name || undefined, phone, phone2 }] : [];
  return [...of('owner', f.ownerName, f.ownerMobile, f.ownerContact), ...of('tenant', f.tenantName, f.tenantMobile, f.tenantContact)];
}

/**
 * One year's receivable and payable accounts, party by party, straight from the posted lines, so the totals agree
 * with the balance sheet: the opening balance, then that year's bills and payments. Money the other way is negative.
 */
export function partyLines(lines: Line[], ledgers: Map<string, Ledger>): PartyLine[] {
  const out: PartyLine[] = [];
  for (const l of lines) {
    const side = ledgers.get(l.ledgerId)?.party, key = partyKey(l);
    if (!side || !key) continue;
    const owed = side === 'receivable' ? l.dr - l.cr : l.cr - l.dr;
    const bill = l.ref === 'opening' || l.ref === 'bill';
    const text = l.ref === 'opening' ? 'Opening balance'
      : l.ref === 'bill' ? ['Bill', l.reference, l.narration].filter(x => x).join(' · ')
      : `${l.ref === 'manual' ? 'Cash' : 'Bank'} ${(side === 'payable') === (owed < 0) ? 'payment' : 'receipt'} · ${l.narration}`;
    out.push({ key, side, date: l.date, text, bill: bill ? owed : 0, paid: bill ? 0 : -owed, account: l.ledgerId });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || +b.text.startsWith('Opening') - +a.text.startsWith('Opening') || b.bill - a.bill);
}

export function balance(lines: PartyLine[], side: Side, key?: string): Balance {
  let bill = 0, paid = 0;
  for (const l of lines) if (l.side === side && (!key || l.key === key)) { bill += l.bill; paid += l.paid; }
  return { bill, paid, balance: bill - paid };
}
