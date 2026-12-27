# PRD — Apartment Association Accounts (PWA)

Working name: **Sentry Accounts**
Status: Draft v0.1 · Date: 2026-12-27

## 1. Summary
A mobile-first Progressive Web App (Angular) for apartment associations to keep their books. The user uploads the bank statement PDF, the app extracts the transactions, suggests an account head and flat number for each line (learning from past entries), and produces Trial Balance, Income & Expenditure (P&L), Balance Sheet and a Flat Outstanding statement.

There is **no backend and no database**. The app is a static site on GitHub Pages. All data lives as JSON files in a GitHub repo (one file per financial year per tenant), read and written from the browser through the GitHub API using the user's token.

## 2. Goals / Non-goals
**Goals**
- Zero hosting cost (GitHub Pages + GitHub repo).
- Installable, mobile-app look and feel, usable on a phone one-handed; works offline for reading and queueing edits.
- Upload a statement as many times as needed with no duplicates.
- Auto-suggest ledger and flat from history; user confirms in a few taps.
- Correct double-entry books with the standard reports.
- Multi-tenant: one deployment serves many associations, data isolated per tenant.

**Non-goals (v1)**
- Bank API/feed integration, payment collection, GST filing, payroll, inventory.
- Real-time multi-user editing (we do sync, not live collaboration).
- Strong server-side access control (see Risks §12).

## 3. Users
| Role | Needs |
|---|---|
| Treasurer (primary) | Upload statements, tag, enter cash items, run reports |
| Secretary / Committee | Read reports, flat outstanding |
| Auditor | Read-only access to all years |
| Flat owner (later) | See own flat's ledger (out of scope v1) |

## 4. Input analysis — `docs/2026-04-APR.pdf`
Findings from the sample statement (IOB, Kottaram Apartment Owner's Association, April 2026, 3 pages, selectable text, ~70 rows):

1. **Text-based PDF**, so it can be parsed in the browser with pdf.js. No OCR needed. Scanned PDFs are unsupported in v1.
2. **The statement has separate DEBIT and CREDIT columns**, but plain text extraction loses the column position (each row shows just one amount). pdf.js returns the x-coordinate of every text item, so the parser reads the **column by position** to decide debit or credit, and uses the **running balance** as a cross-check (`balance − previous balance` positive = credit, negative = debit). If position is ambiguous, the balance decides. The opening balance for the first row is taken from the prior statement or entered by the user (here 96,491.19 before the first row, derivable as 100241.19 − 3750). A row whose delta does not match its amount is flagged. Total Debit/Credit in the statement footer is used as a checksum (April: Dr 127,956.56, Cr 252,900.00).
3. **Narration spans 2–3 lines** and rows start with a date `DD-MMM-YYYY`. The parser groups lines per row.
4. **Optional CHQ NO** (e.g. 767862) precedes narration on cheque rows.
5. **COD column** values: `TRF`, `CSH`, `CLR`. Kept as given.
6. **Footer/header text appears mid-stream** (the "Total Debit… This is a computer generated…" block sits before the last two rows). The parser must ignore it and not stop at it.
7. **Row types seen**, which drive auto-tagging:
   - Maintenance receipts: ₹3,750 (monthly), also ₹7,500 (2 months) and larger arrears (15,000 / 20,000 / 25,000). Via NEFT / IMPS / UPI / cash deposit.
   - Cash deposits `BY CASH <person>` (collection handed in by a person).
   - Guest room rent (₹1,600), clearing cheque credits (`BY CLG`).
   - Expenses: `TO CASH <name>` (cash withdrawals/petty cash), cheques to vendors (Executive Engineer = electricity/KSEB, Biogenic Labs, chemical supplier, etc.), NEFT vendor payments.
   - Bank charges: `CHARGES FOR PORD CUSTOMER PAYMENT` (₹1.78 / ₹4.72), linked to the NEFT row just before them.
8. **Flat number is usually not in the narration.** Only some rows contain it ("5A ARUNKUM", "FLAT6", "FLAT 11 A", "MMC 11B"). Most only carry the payer's name, UPI id or masked account. So flat mapping has to be **learned per payer** and confirmed once.
9. The same person can pay for multiple flats and a flat can be paid by different people (tenant, owner, family) — mapping is many-to-many in principle, one flat per transaction (or split, see §6.5).

## 5. Key concepts
- **Tenant** — one association. Own folder/repo, own chart of accounts, flats, users.
- **Financial year (FY)** — default April–March (India). One JSON file per FY.
- **Ledger / account head** — node in the chart of accounts (Income, Expense, Asset, Liability, Fund).
- **Flat** — unit with number, owner name, monthly maintenance amount, opening dues.
- **Transaction (bank line)** — a row imported from a statement.
- **Journal entry** — balanced Dr/Cr record. Every bank line, manual entry and demand posts to one.

## 6. Functional requirements

### 6.1 Login & session
- Login screen fields: **GitHub username, personal access token, Financial Year** (FY defaults to the current one). The repo, branch and other fixed values come from `assets/app-config.txt` (see D1). One app = one repo, so there is no tenant picker.
- On login the app calls GitHub with the user's token to check: (1) the token is valid and belongs to the typed username (`GET /user`); (2) the user has access to the repo and at what level (`GET /repos/{repo}/collaborators/{user}/permission`). Wrong token, not a collaborator, or no access = no data shown. Then it fetches the FY JSON and master data, stores a local copy (IndexedDB), and opens the dashboard.
- **Roles** come from the GitHub permission: `admin`/`write` = editor (can import, tag, post, change masters); `read` = viewer (reports only). An optional `roles.json` in the repo can add finer app roles (Treasurer, Secretary, Auditor, display names).
- Users are added or removed by the repo owner as collaborators on GitHub. Each user creates their own fine-grained token (Contents: read/write on this repo only). The token is kept on the device encrypted with a key derived from a PIN/passphrase the user sets on first login (never in the app files); lock after inactivity; logout wipes the token and local data (option to keep the offline cache).
- Every sync commit is authored as the logged-in user, so git history is the audit log.

### 6.2 Statement upload & extraction
- Pick a PDF (mobile file picker / share-to-app on Android later).
- Parse in-browser (pdf.js, using text positions to split columns), extract: DATE, CHQNO, NARRATION, COD, DEBIT, CREDIT and BALANCE. Balance is stored but not shown; it is used to verify direction and for the duplicate fingerprint.
- Show a **preview/review screen** before saving: count of rows, total Dr/Cr vs statement footer totals, rows with warnings (balance mismatch, unparsed row).
- Save into the FY file as raw bank transactions plus a record of the import (file name, period, hash, counts, who, when).
- Transactions dated outside the selected FY are rejected or routed to the correct FY file (user choice).

### 6.3 Duplicate prevention
- Each bank line gets a **fingerprint** = hash of (date, chqno, direction, amount, normalised narration, running balance). Balance is included so two genuinely identical same-day payments (very common: several ₹3,750 `BY CASH SASIDHARAN` rows on 07-APR) are *not* collapsed, while a re-upload of the same statement or an overlapping period produces identical fingerprints.
- On import, existing fingerprints are skipped; the summary shows "58 new, 12 already present, 0 conflicts".
- Same fingerprint with a different tag is never overwritten by an import; the user's tags win.
- Whole-file hash is also stored for a quick "this exact file was already imported" warning.
- Overlapping/partial statements are supported (e.g. 1–15 Apr then 1–30 Apr).

### 6.4 Smart tagging (ledger + flat)
Per line, suggest `ledger` and `flatNo` with a confidence and a reason, ordered by:
1. **Exact payer match**: normalised payer key (name from narration, UPI id, masked account number, cheque payee) previously confirmed → same ledger and flat.
2. **Flat number in narration** (regex: `FLAT ?\d+`, `\d+[A-Z]`, "5A") validated against the flat master.
3. **Keyword rules** (user-editable): `MAINT`, `SC`, `MMC`, `ASSET` → Maintenance income; `GUEST ROO` → Guest room rent; `CHARGES FOR PORD` → Bank charges; `EXECUTIVE ENGINEER` → Electricity.
4. **Amount pattern**: amount equal to a flat's monthly maintenance (3,750) or a multiple (7,500).
5. **Fuzzy similarity** (token/Levenshtein) against past tagged narrations.
6. **Bank charge pairing**: a charges row that follows an outgoing NEFT is linked to it.
- UI: card per line with suggested chips; swipe/tap to accept, tap to change. Bulk "accept all high-confidence" and "accept all in this payer group".
- Confirming a tag **teaches** the system (stores payer key → ledger/flat). Low confidence stays "Untagged" and is highlighted. Nothing posts to the books until tagged (or sent to Suspense).
- Cash withdrawals (`TO CASH`) can be tagged to Petty Cash, an Expense head or an Income head; the same applies to `BY CASH` deposits (see D4). Past tagging of the same payee or amount is used as the suggestion.

### 6.5 Flat handling
- Flat master: flat no, owner, tenant (optional), monthly maintenance, opening balance (due/advance), aliases/payers.
- Any flat-related income line must have a flat. One transaction can be **split across months** (e.g. ₹7,500 = Apr + May) and across flats if needed.
- Receipts apply to the flat's oldest dues first (FIFO) unless the user assigns a period.

### 6.6 Manual entries (other income / expense)
- Simple form: **Date, Narration, Amount, Type (Income / Expense)** plus Ledger, optional Flat, payment mode (cash/bank).
- Same list, editing and sync rules as imported lines; marked `source: manual`.
- Edit and soft-delete with audit trail (who/when).

### 6.7 Maintenance demand (assumption, see Q4)
- Generate monthly demand per flat (default ₹3,750). Posts Dr Flat Receivable / Cr Maintenance Income. Receipts then clear the receivable. Needed for outstanding and accrual-basis books.

### 6.8 Reports (all FY-scoped, exportable to PDF/CSV/share)
- **Trial Balance** — all ledgers with Dr/Cr, totals tally, opening + movement + closing.
- **Income & Expenditure (P&L)** — income and expense grouped by head; surplus/deficit.
- **Balance Sheet** — Assets (bank, cash, flat receivables, deposits) and Liabilities/Funds (advances, corpus/sinking fund, accumulated surplus).
- **Flat Outstanding** — per flat: opening, demanded, received, outstanding, months overdue; drill-down to the flat ledger; filter by overdue.
- Period filter (month / quarter / FY to date).
- Each report number drills down to its transactions.

### 6.9 Master data
- Chart of accounts (seeded with a standard apartment-association template; editable).
- Flats, tagging rules, payer mappings, opening balances, bank account details.

### 6.10 Sync (Git as the database)
- Data layout (per tenant repo, or folder in a shared private repo — Q2):
  ```
  /{tenantId}/master.json          chart of accounts, flats, rules, users
  /{tenantId}/fy-2026-27.json      transactions, journals, imports for the FY
  /{tenantId}/fy-2025-26.json
  ```
- **On login**: pull latest (compare remote commit/blob SHA with local; download if changed).
- **On every save**: write locally first (IndexedDB), then commit the JSON file to GitHub via the REST/Contents API. Offline edits queue and push when online.
- **Conflicts**: if the remote moved, fetch it, **merge by record id** (each record has a UUID and `updatedAt`/`rev`), last-writer-wins per record, deletes are tombstones; if the same record changed on both sides show a "resolve" screen. Never silently overwrite.
- Commit messages are descriptive (`Import statement 2026-04 (58 new)`, `Tag 12 lines`) and commit author = app user id, so Git history doubles as the audit log.
- Manual "Sync now" button and sync status indicator (synced / pending / offline / conflict).
- Large FY files: records stored compactly; if a file approaches ~1 MB consider per-month splitting (v2). The GitHub Contents API limit is 100 MB, but practical performance matters.

## 7. Non-functional requirements
- **Mobile app feel**: target 360–430 px wide; bottom tab bar (Home, Transactions, Upload, Reports, More), large touch targets (≥44 px), pull-to-refresh, bottom sheets, swipe actions, skeleton loaders, light/dark.
- **PWA**: web manifest, service worker (Angular `@angular/pwa`), installable, offline shell, offline read of cached data, background sync of pending commits where supported.
- **Performance**: first load < 3 s on 4G; statement of 200 rows parsed and tagged < 3 s on a mid-range phone.
- **Privacy**: tenant data private (private repo); no third-party analytics.
- **Accessibility**: WCAG AA contrast, screen-reader labels.
- **Money handling**: stored as integer paise (no floating point); currency INR, Indian digit grouping.
- **Browser support**: current Chrome/Safari (iOS 16.4+ for PWA install) and Edge.

## 8. Tech approach
- Angular (latest), standalone components, signals, Angular Material or Ionic-style mobile UI components, `@angular/pwa`.
- State: a local store (IndexedDB via Dexie) as the working copy; services for Git sync, parsing, tagging, ledger and reports.
- PDF parsing: `pdfjs-dist` in a web worker.
- Git access: GitHub REST API (`/repos/.../contents`, `/git/*`) with a fine-grained token scoped to the data repo. Considered `isomorphic-git`: heavier and needs a CORS proxy, so REST is preferred.
- Hosting: GitHub Pages for the app (app repo is separate from the data repo(s)); GitHub Actions to build and deploy.
- Tests: unit tests for the parser (sample PDF as fixture), dedup, tagging, and report maths (TB must balance).

## 9. Data model (sketch, JSON)
```jsonc
// fy-2026-27.json
{
  "schema": 1, "tenantId": "kottaram", "fy": "2026-27",
  "imports":   [{ "id", "fileName", "fileHash", "periodFrom", "periodTo", "openingBal", "closingBal", "newCount", "dupCount", "by", "at" }],
  "bankTxns":  [{ "id", "fp", "date", "chqNo", "narration", "cod", "debit", "credit", "balance",
                  "importId", "ledgerId", "flatNo", "tagSource": "auto|manual|rule", "confidence", "status": "untagged|tagged|posted", "rev", "updatedAt", "deleted" }],
  "manualTxns":[{ "id", "date", "narration", "amount", "type": "income|expense", "ledgerId", "flatNo", "mode" }],
  "demands":   [{ "id", "flatNo", "month", "amount", "ledgerId" }],
  "journals":  [{ "id", "date", "refType", "refId", "lines": [{ "ledgerId", "dr", "cr", "flatNo" }] }]
}
// master.json: ledgers[], flats[], payerMap[], rules[], bankAccount{}, users[]
```

### 9a. Tables (JSON collections)
Amounts are integers in paise. Every record has `id` (UUID), `rev`, `updatedAt`, `updatedBy`, `deleted` (tombstone).

**master.json** (shared across years)
| Table | Fields |
|---|---|
| ledgers | id, code, name, type (asset/liability/income/expense/fund), group, parentId, isBank, isCash, isFlatLedger, active |
| flats | flatNo, ownerName, tenantName, phone, monthlyMaintenance, openingDue (paise, +due/-advance), active |
| payerMap | id, payerKey, flatNo, ledgerId, count, lastUsed |
| rules | id, keyword/regex, field (narration/cod/amount), ledgerId, flatNo?, priority |
| fds | id, bank, fdNo, principal, rate, startDate, maturityDate, interestMode, ledgerId, status |
| bankAccounts | id, bankName, accountNo, ifsc, ledgerId |
| roles (optional) | githubUser, displayName, role |
| settings | key, value (FY start month, default maintenance, etc.) |

**fy-YYYY-YY.json** (one file per financial year)
| Table | Fields |
|---|---|
| openingBalances | ledgerId, flatNo?, debit, credit |
| imports | id, fileName, fileHash, bankAccountId, periodFrom, periodTo, openingBal, closingBal, totalDr, totalCr, newCount, dupCount, by, at |
| bankTxns | id, fp (fingerprint), importId, date, chqNo, reference (bank narration, never edited), narration (user's own text, starts as a copy of reference), cod, debit, credit, balance, ledgerId, flatNo, flatMonths[], tagSource (auto/rule/manual), confidence, suggestedLedgerId, suggestedFlatNo, status (untagged/tagged/posted), linkedTxnId (bank charge pairing) |
| manualTxns | id, date, narration, amount, type (income/expense), mode (cash/bank), ledgerId, flatNo?, cashLedgerId |
| demands | id, flatNo, month (YYYY-MM), amount, ledgerId |
| journals | id, date, refType (bank/manual/demand/fd/opening), refId, narration |
| journalLines | id, journalId, ledgerId, flatNo?, dr, cr |
| fdEvents | id, fdId, date, type (open/interest/tds/renew/close), amount, bankTxnId? |
| auditLog | git history is the audit log; no table |

**Implementation notes (v1 build).** `journals`, `journalLines` and `fdEvents` are not stored: journal lines are derived on the fly from `bankTxns`, `manualTxns`, `demands` and `openingBalances` (always consistent, smaller files). Untagged bank lines post to a **Suspense** ledger so the trial balance always tallies. Flat opening dues live in `openingBalances` (ledger `MAINT_RECV`, with `flatNo`), not on the flat record, so each year carries its own opening. Demand ids are deterministic (`d-<flat>-<YYYY-MM>`) so two devices generating demand merge cleanly. FDs are a master list; each FD has its own asset ledger and opening/closing is done by tagging bank lines.

Reports (TB, P&L, Balance Sheet, Flat Outstanding) are computed from `journalLines` + `openingBalances`; they are not stored.

## 10. Screens (mobile)
Login · Dashboard (bank balance, month income/expense, untagged count, overdue flats) · Upload statement · Import review (tag queue) · Transactions (search/filter, tag status) · Transaction detail/tag sheet · Add income/expense · Flats list & flat ledger · Reports (TB, P&L, BS, Outstanding) · Masters (ledgers, flats, rules) · Sync status/conflicts · Settings/logout.

## 11. Milestones
1. **M1 Foundation**: Angular PWA shell, mobile layout, login, GitHub sync layer, master data seed.
2. **M2 Import**: PDF parser (validated against the April 2026 sample, totals tie out), dedup, import review.
3. **M3 Tagging**: payer mapping, rules, suggestions, flat assignment, manual entries.
4. **M4 Books & reports**: journals, demand, TB, P&L, BS, flat outstanding, PDF/CSV export.
5. **M5 Hardening**: conflict resolution, offline queue, multi-FY, roles, polish and tests.

## 12. Risks & constraints (important)
- **No secret is shipped in the app.** Because each user logs in with their own GitHub token, `app-config.txt` contains only non-secret values (repo name, branch, title, defaults) and can safely sit in a public app repo on GitHub Pages. Access control is enforced by GitHub itself (private repo + collaborators), not by browser code. Do **not** put any token in that file; GitHub's secret scanning would also revoke it.
- **Repo ownership**: fine-grained tokens can only be scoped to repos owned by the token's resource owner or by an organization they belong to (or are an outside collaborator of, if the org allows it). So the data repo should live in a **free GitHub organization** created for the association. Verify with one test user before building on this (Q15).
- **Token storage**: a personal access token in the browser is a sensitive secret. Mitigate: fine-grained token limited to the one data repo, contents read/write only, with an expiry; encrypted on the device with the user's PIN; never logged; users revoke it on GitHub if a phone is lost.
- **Private repo + GitHub Pages**: Pages for a private repo needs a paid plan, but the *app* repo can be public (it holds no data) while the *data* repo is private. Free.
- **Rate limits**: 5,000 authenticated API requests/hour — fine for this use. Commit per save should be debounced/batched.
- **Concurrent edits** by two treasurers produce conflicts; handled by per-record merge, but a long-offline device can diverge.
- **Statement format drift**: other banks or layout changes break the parser. Keep parser pluggable per bank; unparsed rows are shown, never dropped.
- **Wrong direction detection** if a statement page is missing (balance chain broken) — flagged on review.
- **Single-file-per-FY growth** and full-file rewrites on each save.

## 13. Decisions made
- **D1. Login and config.** **One deployment of the app serves one repo (one association).** Non-secret fixed values are hard-coded in a text file in the app's resources folder, `src/assets/app-config.txt`:
  ```
  tenantName=AKOTT
  appTitle=Kottaram Apartment Owners Association
  repo=AKOTT-org/AKOTT
  branch=main
  fyStartMonth=4
  currency=INR
  defaultMaintenance=3750
  ```
  Other fixed values (bank name and account, flat list, starter ledgers, tagging rules) can also be seeded from text/JSON files in the same folder. **There is no shared token and no password database.** Each user logs in with their **own GitHub username and fine-grained personal access token**; GitHub (private repo + collaborators) decides who may read or write, and the app maps that permission to a role (see §6.1). GitHub no longer accepts account passwords for API access, so a token is required.
- **D2. Tenancy** = one **private GitHub repo per association**; tenant id = repo name. The app repo is separate and holds no data.
- **D3. Maintenance** = flat ₹3,750 per flat per month, **no other charges and no penalty/interest**. Demand is generated monthly (§6.7) and outstanding = demanded − received. Opening dues per flat and the opening bank balance will be provided by the user and entered through an Opening Balances screen.
- **D4. Cash handling** = a **Petty Cash (cash in hand) ledger** exists. Cash withdrawals (`TO CASH`) and cash deposits (`BY CASH`) can each be tagged to any of: Petty Cash, an Expense head, or an Income head (incl. flat maintenance). The tagging sheet therefore offers all three for both directions, and a petty cash book shows its running balance.
- **D5. Ledger list** does not exist yet, so the app ships a **starter chart of accounts template** (editable) and a first-run setup wizard. **Fixed Deposits exist**, so the template includes FD (asset, one sub-ledger per FD with bank, amount, rate, maturity date), FD interest income, accrued interest receivable and TDS receivable, plus FD creation/renewal/closure as a transfer between Bank and FD.

## 14. Open questions
**Accounting**
- **Q5a.** Please share the list of FDs (bank, principal, rate, start and maturity date, where interest is credited) and the FD interest as booked so far.
- **Q5b (answered).** Ledger heads: KWA, KSEB, Repairs, MMC, Printing & Stationery, Lift AMC, STP, Salary, General Expense, Lift Usage Charges, Guest House Income, WTP, Diesel, Petty Cash, Festival Allowance, Mobile Charges (built into the starter chart). Confirmed: Lift Usage Charges is income.
- **Q5c.** Flats: 44, seeded from `app/public/flats.txt` as 1A-11D (11 floors x A-D); numbering confirmed (1A, 1B, 1C, 1D, 2A …); owner names still to be sent. Advances are shown against MMC only (a flat's credit balance). Opening dues per flat and the bank opening balance as at the start of the FY (I inferred 96,491.19 on 01-APR-2026, please confirm).
- **Q5d.** Other balance-sheet items besides bank, petty cash and FDs: corpus/sinking fund, advances from members, loans, deposits payable?
- **Q9. Financial year**: April–March confirmed? Should closing balances carry forward to the next FY automatically (recommended)?

**Security / config**
- **Q15.** Will you create a free GitHub organization for the association and keep the data repo there? Please test once that a member's fine-grained token can be limited to that repo (the org may need to allow outside collaborators / fine-grained tokens).
- **Q16 (answered).** One deployment per association/repo; fixed values in `app-config.txt` (no secrets). "Multi-tenant" means the same codebase is deployed once per association, each with its own config and repo. Users log in with their own GitHub username and token.

**Product**
- **Q10.** Are other banks/statement formats (CSV/Excel) expected, or only this IOB PDF for now?
- **Q11.** Roles needed in v1 (treasurer edit vs read-only members)? Should flat owners eventually log in to see their own outstanding?
- **Q12.** Report output: is PDF/share-to-WhatsApp needed, and is a particular Indian association report format expected for audit?
- **Q13.** Language: English only, or also Malayalam labels?
- **Q14.** UI library preference (Angular Material vs Ionic components)? Default: Angular Material customised for mobile.

## 15. Acceptance criteria (v1)
- Uploading `2026-04-APR.pdf` yields all rows with correct date, chq no, narration, COD, debit/credit; extracted totals equal Dr 127,956.56 / Cr 252,900.00.
- Uploading it a second time creates **0** new records; uploading an overlapping statement adds only the new rows.
- After tagging April, a May statement suggests the same ledger and flat for repeat payers with ≥90 % accuracy on repeat payers.
- Trial Balance debits equal credits; Balance Sheet balances; flat outstanding ties to the receivable ledger.
- A change on one device appears on another after login/sync; offline edits sync later without data loss; conflicts are surfaced, not overwritten.
- App installs on Android Chrome and iOS Safari and passes Lighthouse PWA checks.


## 16. Pending invoices (added)

- Memo list only: expenses stay recorded when the bank payment is tagged (no accrual postings).
- `master.json` -> `invoices[]`: id, vendor, date, reference (invoice no.), narration (period such as yearly/monthly goes here), amount (total only), status pending|paid, paidDate, paidNote, paidTxnId, attachments[] (name, path, type, size).
- Attachments (PDF, scans, photos) are uploaded to the data repo under `attachments/inv-<id>/`; photos are shrunk to max 1600 px JPEG, PDFs up to 8 MB. Uploading needs a connection.
- A bank debit with the same amount as a pending invoice shows a "Matches pending invoice" prompt with a Mark paid button. Home shows the pending total.
- Also added: dated flat dues (`fy.flatDues[]`), ledger statements for every account and flat (`core/statement.ts`).
