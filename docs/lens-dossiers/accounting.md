# Lens dossier — Accounting

## 1. Purpose
The Accounting lens is the user's bookkeeping surface: chart of
accounts, journal entries, expenses, bills, invoices (including
Stripe-backed invoices & payments), customers, estimates, recurring
invoices, payroll, budgets, sales tax, ratios and AR aging — a full
double-entry ledger (every expense auto-posts Dr Expense / Cr Cash;
every invoice posts its receivable/revenue entry).

## 2. Layout map
- **Dashboard header** — CASH ON HAND · REVENUE · EXPENSES · NET
  INCOME · OPEN INVOICES · Open bills, customer/vendor counts, and
  the data-tier label.
- **Expenses** — rows expand to an inline detail ("<number> · journal
  <je id>") with **Edit** and **Void** (Void arms a "Confirm void";
  a voided expense stays listed with a VOID badge — Void is the only
  removal path). "New expense" form: Expense account · Amount ·
  Vendor · Date · Memo · Receipt URL · "Post expense (auto Dr
  Expense / Cr Cash)", with an inline role="alert" error line.
- **Invoices & Payments (Stripe panel)** — "New invoice" composer:
  Customer name · customer email · Total $ · Save; invoice cards
  carry status badges (PAID etc.) and a **Credit note** button on a
  paid invoice. A dismissible red error banner serves the panel.
- **AR Aging tab (workbench)** — its own invoice create form
  (Customer name · Total · Issued · Due) with an inline error line.
- **Plus** — bills (AP), customers, estimates, recurring invoices,
  payroll, budgets, inventory, purchase orders, ratios, sales-tax
  panels, and the Lens tools Activity timeline (the lens's status
  surface — there is no separate System Status button).

## 3. Data
Server domain `accounting` (server/domains/accounting.js), per-user
ledger state. Actions the walk exercised or read: expenses-list /
expenses-create / expenses-update / expenses-void (validation:
amount > 0; date must be a real YYYY-MM-DD date; account must exist
in the caller's chart of accounts), invoice-create (refuses by name:
"Customer name is required." / "Total must be a number greater
than 0."), invoice-mark-paid / invoice-void / invoice-credit-note,
bills-create, coa-list, aging-ar. Journal entries post automatically
with each expense/invoice/bill.

## 4. Core actions
Walked live 2026-11-29 (Tester):
- **Load clean** — WORKING: two fresh loads, zero failed requests in
  the Activity timeline (8 successful entries each), no error
  banners; the sweep-era intermittent 422/404s do not reproduce
  (CS-accounting-fix-accounting-009).
- **Correct an expense** — WORKING: a row opens in detail with Edit
  and Void; corrections no longer need manual journal entries
  (CS-accounting-fix-accounting-010).
- **Post an expense** — validation WORKING for blank (refused:
  "Choose an expense account.") and amount 0 ("Amount must be a
  number greater than 0."), FAILING as walked for a future date: a
  2099-11-29 expense saved silently. Fixed in the slice-2 stack
  (commit cb724493e9: form + server refuse a future date, "Date
  cannot be in the future."); VERIFIED awaits deploy + re-walk
  (CS-accounting-fix-accounting-011).
- **Correct a paid invoice** — WORKING: the PAID invoice carries a
  Credit note button (server also exposes invoice-void); a paid
  invoice is not permanent (CS-accounting-fix-accounting-014).
- **Create an invoice** — FAILING as walked in the Stripe panel's
  composer: Save with blank customer/total and Save with a −50 total
  were silent no-ops (nothing saved, no message). The server already
  refuses both by name; the composer's guard returned silently.
  Fixed in the slice-2 stack (commit c754fde8b0: the guard now sets
  the panel's error banner with the server's wording); VERIFIED
  awaits deploy + re-walk (CS-accounting-fix-accounting-015). The
  workbench Aging tab's separate invoice form already validates
  visibly.

## 5. Check specs
CS-accounting-fix-accounting-009 · CS-accounting-fix-accounting-010 ·
CS-accounting-fix-accounting-011 · CS-accounting-fix-accounting-014 ·
CS-accounting-fix-accounting-015 (filed with this seat's CB-1451
slice-2 dossier lines, 2026-11-29).

## 6. Known gaps
- FIX-accounting-011 and FIX-accounting-015 are fixed in the local
  slice-2 stack only; both verdicts stay FAILING until the stack
  deploys and the re-walk passes — the office notes accounting's
  formal closure completes on landing plus re-walk.
- A voided expense cannot be removed from the list (by design it
  stays as the ledger's record, VOID-badged); the walk's voided
  probe expense EXP-00002 remains on the Tester account in that
  state.
- Two different invoice-create forms exist (the Stripe panel's
  composer and the Aging tab's form) with separate validation
  surfaces — only the composer's was silent; the duplication itself
  is a standing confusion risk.

## 7. Redesign notes
No visual decisions here (Ramaj decides look and feel). Friction
worth his eye: the lens has two invoice composers that behave
differently, so "the invoice form" is ambiguous; expenses can be
voided but never removed, which is correct ledger practice but
reads as clutter without an explanation on the surface; and the
validation style is inconsistent across panels — some refuse with a
named inline message, others (until the 015 fix) failed in silence.

## 8. Day Book redesign (2026-12-23, Tier 2 #3, local — not merged)
Primary surface is now the Day Book: Books · Entries · Reconcile ·
Reports · Tax Pack once, ruled cream spread, ink-navy sole action
("Start reconciling"), aligned debit/credit columns, double-ruled
totals. Records/reconcile/reports only — money off, no payments,
fees, filing or advice. Previous books tools (invoices, bills,
customers, vendors, payroll, budgets, inventory, ratios) stay
collapsed below on the same journal; workbench drawer preserved;
platform CC wallet strip removed from this page (different concept
from the books' cash).

Honesty contract, pinned in
`server/tests/accounting-daybook-honesty.test.js` (11) and
`concord-frontend/tests/accounting-daybook.test.tsx` (4):
- Unbalanced posting refused server-side with the difference named;
  form disables Post and shows the difference in red.
- Posted entries never edit/delete (`je-edit`/`je-delete` refuse);
  corrections post a reversing entry with a required reason, original
  kept and marked; double reversal refused.
- Period close locks posting into closed dates; reopen requires a
  recorded reason.
- Reconcile suggestions are suggest-only (exact amount+sign, cash
  line, ≤14 days, basis stated); a person confirms every tick;
  amount mismatch / already-matched refused; uncategorize reverses
  instead of silently deleting the journal entry.
- Statement import dedupes (bank ref identifies a line across import
  routes), validates real dates, reports rejected rows with reasons,
  source stated (manual/statement import, never implied bank sync).
- Reports computed from posted journal only; Money in/out/What's
  left reconcile to cash lines; percentages null when revenue is not
  positive; balance-sheet imbalance named, never plugged.
- Tax Pack is a gathered/missing checklist from the user's records
  with marks/notes; explicitly not filing, not advice, not a
  tax-owed estimate; recorded sales-tax payable is account 2100's
  journal balance only.
- Currency/tax label/book name start unset; no USD/GBP/VAT or locale
  assumed anywhere (FX actions refuse until the user states a book
  currency).
- Connections: Finance transactions → entries (user-confirmed
  category→account mapping, cash account chosen, unmapped skipped
  never guessed, source/sourceId idempotent, currency mismatch
  skipped) against `STATE.financeLens.ledger` — shape verified
  against merged Finance/Plaid main; Trades invoices → entries
  (Dr AR / Cr Revenue / Cr recorded Sales Tax Payable; refuses when
  subtotal+tax ≠ total, no plug; recorded payment posts separately;
  each recognition/payment once). Ecosystem footer: Wallet record,
  Local receipts in Docs, Analytics reports, Calendar deadlines,
  Finance, Trades.
- Manifest tier was already REAL_FREE (no false Simulated banner);
  label/actions/copy updated to the Day Book.

Walk: live dev-server walk 33/33 with labelled TEST data (desktop +
true 390px resize), screenshots in the build folder. Readiness:
**Not ready** until merge + deploy + independent live second walk
(desktop + true 390px). Known gaps: old-tools panels keep their own
older styling inside the collapsed section; Finance/Trades import
previews walked empty (populated import pinned server-side, not yet
walked with populated Finance/Trades records in one account).
