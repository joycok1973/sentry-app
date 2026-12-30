import { money } from './utils';

/** Turns two versions of a data file into plain-word lines saying what changed. */

type Row = Record<string, unknown> & { id: string; deleted?: boolean };
export type Doc = Record<string, unknown>;

const TABLES: Record<string, string> = {
  bankTxns: 'Bank entry', manualTxns: 'Manual entry', openingBalances: 'Opening balance', flatDues: 'Dated flat dues',
  demands: 'Maintenance demand', imports: 'Statement upload', ledgers: 'Account head', flats: 'Flat', invoices: 'Invoice',
  fds: 'Fixed deposit', bankAccounts: 'Bank account',
};
// payerMap and rules are the app's own memory, not something a person reads as an edit
const FIELDS: Record<string, string> = {
  ledgerId: 'account head', flatNo: 'flat', splits: 'split', narration: 'narration', amount: 'amount', debit: 'debit', credit: 'credit',
  date: 'date', name: 'name', active: 'active', group: 'group', type: 'type', ownerName: 'owner', tenantName: 'tenant',
  ownerMobile: 'owner mobile', ownerContact: 'owner contact', tenantMobile: 'tenant mobile', tenantContact: 'tenant contact',
  monthlyMaintenance: 'monthly maintenance', status: 'status', reference: 'reference', vendor: 'vendor', paidDate: 'paid date',
  paidNote: 'paid note', mode: 'mode', principal: 'principal', rate: 'rate', maturityDate: 'maturity date',
};
const MONEY = new Set(['amount', 'debit', 'credit', 'monthlyMaintenance', 'principal']);
const MANY = 10;      // more additions than this in one table are only counted
const LIMIT = 100;

export function describeChanges(before: Doc, after: Doc, ledgerName: (id: string) => string): string[] {
  const out: string[] = [];
  const show = (field: string, v: unknown): string => {
    if (v === undefined || v === null || v === '') return 'none';
    if (field === 'ledgerId') return ledgerName(String(v));
    if (MONEY.has(field)) return '₹' + money(Number(v));
    if (field === 'splits') return (v as { flatNo: string; amount: number }[]).map(s => `${s.flatNo} ₹${money(s.amount)}`).join(', ');
    if (typeof v === 'boolean') return v ? 'yes' : 'no';
    return String(v);
  };
  const label = (table: string, r: Row): string => {
    const bits: string[] = [];
    if (table === 'bankTxns') bits.push(String(r['date']), String(r['reference'] ?? r['narration'] ?? '').slice(0, 40), '₹' + money(Number(r['credit'] || r['debit'] || 0)));
    else if (table === 'manualTxns') bits.push(String(r['date']), String(r['narration']), show('amount', r['amount']));
    else if (table === 'openingBalances') bits.push(ledgerName(String(r['ledgerId'])), r['flatNo'] ? `flat ${r['flatNo']}` : '', Number(r['debit']) ? show('debit', r['debit']) + ' Dr' : show('credit', r['credit']) + ' Cr');
    else if (table === 'flatDues' || table === 'demands') bits.push(`flat ${r['flatNo']}`, String(r['month'] ?? r['date']), show('amount', r['amount']));
    else if (table === 'imports') bits.push(String(r['fileName']), `${r['newCount']} new rows`);
    else if (table === 'flats') bits.push(String(r['flatNo']));
    else if (table === 'invoices') bits.push(String(r['vendor']), show('amount', r['amount']));
    else bits.push(String(r['name'] ?? r['fdNo'] ?? r.id));
    return `${TABLES[table]}: ${bits.filter(Boolean).join(' · ')}`;
  };

  for (const table of Object.keys(TABLES)) {
    const old = new Map(((before[table] ?? []) as Row[]).map(r => [r.id, r]));
    const added: string[] = [];
    for (const r of (after[table] ?? []) as Row[]) {
      const o = old.get(r.id);
      if (!o || (o.deleted && !r.deleted)) { if (!r.deleted) added.push(`Added ${label(table, r)}`); continue; }
      if (r.deleted) { if (!o.deleted) out.push(`Deleted ${label(table, o)}`); continue; }
      const changes = Object.keys(FIELDS).filter(f => JSON.stringify(o[f] ?? '') !== JSON.stringify(r[f] ?? ''))
        .map(f => `${FIELDS[f]} ${show(f, o[f])} → ${show(f, r[f])}`);
      if (changes.length) out.push(`${label(table, r)} — ${changes.join('; ')}`);
    }
    if (added.length > MANY) out.push(`Added ${added.length} records: ${TABLES[table]}`);
    else out.push(...added);
  }
  for (const [key, name] of [['appTitle', 'full name'], ['tenantName', 'short name']]) {
    const was = (before['settings'] as Doc | undefined)?.[key], now = (after['settings'] as Doc | undefined)?.[key];
    if (now && was !== now) out.push(`Association ${name}: ${was ?? 'default'} → ${now}`);
  }
  return out.length > LIMIT ? [...out.slice(0, LIMIT), `… and ${out.length - LIMIT} more changes`] : out;
}
