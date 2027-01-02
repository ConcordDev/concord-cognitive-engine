// economy/tax-center.js
// Phase 3-3 — Tax Center + document lifecycle + accountant access.
//
// Invariants:
//  - One source of truth: position/document totals derive from the
//    reconciled ledger, never lens totals, never caller-supplied sums.
//  - Concord never issues a tax form merely because it holds a record:
//    generation requires an established obligation (responsible party +
//    who determined it + basis). The responsibility map below is a
//    counsel-pending data structure, not a determination.
//  - Corrections preserve the original + explain the change (§K.3).
//  - Tax identifiers: isolated encrypted store (existing sealed
//    envelope), minimally collected (W-9 necessity gate), masked
//    display, excluded from ordinary agent access (§K.4). No envelope
//    key configured -> collection fenced, nothing stored plaintext.
//  - Accountant access is read-only, expiring, owner-granted, and
//    every access (granted or denied) is logged immutably.
//  - Not an accountant, no compliance guarantee: clean records so the
//    owner + their accountant don't reconstruct the year (§J).

import { randomUUID } from "crypto";
import { POLICY_VERSION } from "./policy-registry.js";
import { notReversedPredicate, effectiveLedgerStatus } from "./ledger.js";
import { CREDIT_ROW_PREDICATE } from "./balances.js";
import {
  encryptWishes, envelopeEncryptionConfigured,
} from "../lib/sealed-envelope-crypto.js";

const uid = (p) => `${p}_` + randomUUID().replace(/-/g, "").slice(0, 16);
const nowISO = () => new Date().toISOString().replace("T", " ").replace("Z", "");
const safeParse = (s, dflt = {}) => { try { return JSON.parse(s); } catch { return dflt; } };

/**
 * Reporting-responsibility map (§K.2): form x payment arrangement ->
 * responsible party. DATA STRUCTURE ONLY — every row counsel_pending
 * until counsel determines obligations per arrangement; code must not
 * treat a row as an established obligation to issue.
 */
export const REPORTING_RESPONSIBILITY_MAP = Object.freeze([
  { form: "1099-K", arrangement: "marketplace_connect", responsibleParty: "stripe", status: "counsel_pending", note: "Connect platform reporting; duplicate Concord issuance would double-report" },
  { form: "1099-K", arrangement: "independent_stripe", responsibleParty: "stripe", status: "counsel_pending", note: "Business's own Stripe relationship reports" },
  { form: "1099-NEC", arrangement: "concord_pays_creator", responsibleParty: "concord", status: "counsel_pending", note: "Only if Concord is payer of record for services/royalties above threshold" },
  { form: "1099-MISC", arrangement: "concord_pays_creator", responsibleParty: "concord", status: "counsel_pending", note: "Royalties box 2 candidate; NEC vs MISC split is counsel's call" },
  { form: "1099-NEC", arrangement: "business_pays_vendor", responsibleParty: "business", status: "counsel_pending", note: "Business is payer; Concord provides records/exports only" },
  { form: "1099-MISC", arrangement: "business_pays_vendor", responsibleParty: "business", status: "counsel_pending", note: "Business is payer; Concord provides records/exports only" },
  { form: "W-2", arrangement: "business_pays_employee", responsibleParty: "business", status: "counsel_pending", note: "Employer obligation; Concord is never the employer of a business's staff" },
  { form: "sales_tax", arrangement: "marketplace_connect", responsibleParty: "undetermined", status: "counsel_pending", note: "Marketplace-facilitator determination owed (audit 17 §4)" },
  { form: "sales_tax", arrangement: "independent_stripe", responsibleParty: "business", status: "counsel_pending", note: "Business registration/nexus; Stripe Tax evaluation Phase 4" },
  { form: "income_records", arrangement: "payee_own_return", responsibleParty: "payee", status: "counsel_pending", note: "Payee always reports own income regardless of forms received" },
].map((r) => Object.freeze(r)));

export function ensureTaxCenterTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS tax_documents (
      id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, tax_year INTEGER NOT NULL,
      form_type TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'generated'
        CHECK(status IN ('generated','delivered','acknowledged','corrected')),
      responsible_party TEXT NOT NULL, obligation_basis TEXT NOT NULL,
      determined_by TEXT NOT NULL, ledger_tx_ids_json TEXT NOT NULL DEFAULT '[]',
      totals_json TEXT NOT NULL DEFAULT '{}', corrects_document_id TEXT,
      correction_reason TEXT, delivered_at TEXT, delivery_channel TEXT,
      acknowledged_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS tax_document_events (
      id TEXT PRIMARY KEY, document_id TEXT NOT NULL, action TEXT NOT NULL,
      actor TEXT, details_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TRIGGER IF NOT EXISTS trg_tax_document_events_immutable_update
      BEFORE UPDATE ON tax_document_events
      BEGIN SELECT RAISE(ABORT, 'tax_document_events is immutable'); END;
    CREATE TRIGGER IF NOT EXISTS trg_tax_document_events_immutable_delete
      BEFORE DELETE ON tax_document_events
      BEGIN SELECT RAISE(ABORT, 'tax_document_events is immutable'); END;
    CREATE TABLE IF NOT EXISTS accountant_access (
      id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, accountant_id TEXT NOT NULL,
      scope TEXT NOT NULL DEFAULT 'tax_center_read', expires_at TEXT NOT NULL,
      granted_by TEXT NOT NULL, revoked_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS accountant_access_log (
      id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, accountant_id TEXT NOT NULL,
      outcome TEXT NOT NULL, details_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TRIGGER IF NOT EXISTS trg_accountant_log_immutable_update
      BEFORE UPDATE ON accountant_access_log
      BEGIN SELECT RAISE(ABORT, 'accountant_access_log is immutable'); END;
    CREATE TRIGGER IF NOT EXISTS trg_accountant_log_immutable_delete
      BEFORE DELETE ON accountant_access_log
      BEGIN SELECT RAISE(ABORT, 'accountant_access_log is immutable'); END;
    CREATE TABLE IF NOT EXISTS tax_unresolved_items (
      id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, tax_year INTEGER NOT NULL,
      kind TEXT NOT NULL, details_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','resolved')),
      resolution TEXT, resolved_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS tax_identity_store (
      id TEXT PRIMARY KEY, owner_id TEXT UNIQUE NOT NULL,
      encrypted_payload TEXT NOT NULL, mask TEXT NOT NULL,
      necessity_basis TEXT NOT NULL, agent_access TEXT NOT NULL DEFAULT 'excluded',
      collected_at TEXT NOT NULL DEFAULT (datetime('now')));
  `);
}

function documentEvent(db, documentId, action, actor, details = {}) {
  db.prepare(`INSERT INTO tax_document_events (id, document_id, action, actor, details_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?)`).run(uid("tde"), documentId, action, actor, JSON.stringify(details), nowISO());
}

function shapeDocument(row) {
  if (!row) return null;
  return {
    id: row.id, ownerId: row.owner_id, taxYear: row.tax_year, formType: row.form_type,
    status: row.status, responsibleParty: row.responsible_party,
    obligationBasis: row.obligation_basis, determinedBy: row.determined_by,
    ledgerTxIds: safeParse(row.ledger_tx_ids_json, []),
    totals: safeParse(row.totals_json, {}),
    correctsDocumentId: row.corrects_document_id, correctionReason: row.correction_reason,
    deliveredAt: row.delivered_at, deliveryChannel: row.delivery_channel,
    acknowledgedAt: row.acknowledged_at, createdAt: row.created_at,
  };
}

// R2 (Phase 3 Audit 2): document rows are credit/income legs ONLY.
// The debit half of a split sale (buyer -> seller, role debit) is a
// linkage pointer, not a credit: naming both legs totalled 18800 for
// 9400 of income, the debit leg alone totalled 9400 for the seller
// and -10000 for the buyer. A row enters a document only when it
// actually credits the owner (CREDIT_ROW_PREDICATE, the platform's
// balance-effect definition) and is an income-type credit — deposits
// of the owner's own money, refunds, fees, withdrawals and reversal
// legs are not payee income.
const NON_INCOME_CREDIT_TYPES = new Set([
  "TOKEN_PURCHASE", "REFUND", "FEE", "WITHDRAWAL", "REVERSAL",
  "BOUNTY_ESCROW", "STAKE_ESCROW", "STAKE_RETURN",
]);

function ledgerTotalsFor(db, ownerId, ledgerTxIds, taxYear) {
  if (!Array.isArray(ledgerTxIds) || ledgerTxIds.length === 0) {
    return { ok: false, error: "ledger_tx_ids_required" };
  }
  // D4: duplicate ids count once.
  const dedupedIds = [...new Set(ledgerTxIds)];
  let totalCents = 0;
  const lines = [];
  for (const txId of dedupedIds) {
    const row = db.prepare("SELECT * FROM economy_ledger WHERE id = ? AND status = 'complete'").get(txId);
    if (!row) return { ok: false, error: "ledger_tx_not_found", ledgerTxId: txId };
    if (row.to_user_id !== ownerId && row.from_user_id !== ownerId) {
      return { ok: false, error: "ledger_tx_not_owner", ledgerTxId: txId };
    }
    // R2: balance-effect-true income credit to the owner only.
    const creditRow = db.prepare(
      `SELECT 1 FROM economy_ledger WHERE id = ? AND ${CREDIT_ROW_PREDICATE}`).get(txId);
    if (row.to_user_id !== ownerId || row.from_user_id === ownerId
      || !creditRow || NON_INCOME_CREDIT_TYPES.has(row.type)) {
      return { ok: false, error: "ledger_tx_not_income_credit", ledgerTxId: txId, type: row.type };
    }
    // D4: reversed rows (append-only history) never enter a document.
    if (effectiveLedgerStatus(db, txId) === "reversed") {
      return { ok: false, error: "ledger_tx_reversed", ledgerTxId: txId };
    }
    // D4: rows belong to their own tax year only.
    if (Number.isInteger(taxYear) && Number(String(row.created_at).slice(0, 4)) !== taxYear) {
      return { ok: false, error: "ledger_tx_wrong_tax_year", ledgerTxId: txId, taxYear };
    }
    const cents = Math.round(row.net * 100);
    totalCents += cents;
    lines.push({ ledgerTxId: txId, type: row.type, cents });
  }
  return {
    ok: true, ledgerTxIds: dedupedIds,
    totals: { totalCents, lines, basis: "derived_from_income_credit_ledger_rows_named" },
  };
}

/**
 * D4: structured obligation gate, checked against the responsibility
 * map — not string presence. The obligation must name the payment
 * arrangement, the form x arrangement pair must exist in the map, the
 * responsible party must be the party the map assigns (a form the map
 * assigns to Stripe/business/payee is never Concord's to issue), the
 * basis must name the arrangement, and the determination must be a
 * counsel/legal determination reference. A fabricated
 * {responsibleParty:"concord", determinedBy:"anyone", basis:"because"}
 * is refused on every leg.
 */
function obligationGate(obligation, formType) {
  const fail = (error, detail) => ({ ok: false, error, detail });
  if (!obligation?.responsibleParty || !obligation?.arrangement
    || !obligation?.determinedBy || !obligation?.basis) {
    return fail("obligation_not_established",
      "Concord never issues a tax form merely because it holds a record; obligation (responsible party, arrangement, determined by, basis) must be established first.");
  }
  const mapRow = REPORTING_RESPONSIBILITY_MAP.find(
    (r) => r.form === formType && r.arrangement === obligation.arrangement);
  if (!mapRow) {
    return fail("obligation_not_in_responsibility_map",
      `No responsibility-map row for form ${formType} under arrangement ${obligation.arrangement}; obligation is not established.`);
  }
  if (obligation.responsibleParty !== mapRow.responsibleParty) {
    return fail("obligation_responsible_party_mismatch",
      `Responsibility map assigns ${formType} under ${obligation.arrangement} to ${mapRow.responsibleParty}, not ${obligation.responsibleParty}.`);
  }
  if (mapRow.responsibleParty !== "concord") {
    return fail("obligation_not_concord_responsibility",
      `${formType} under ${obligation.arrangement} is ${mapRow.responsibleParty}'s to issue; Concord issuing it would double-report.`);
  }
  if (!/^(counsel|legal)([_:-]|$)/i.test(String(obligation.determinedBy))) {
    return fail("obligation_not_established",
      "Determination must be a counsel/legal determination reference, not a caller assertion.");
  }
  if (!(obligation.basis === obligation.arrangement
    || String(obligation.basis).startsWith(`${obligation.arrangement}:`)
    || String(obligation.basis).startsWith(`${obligation.arrangement}_`))) {
    return fail("obligation_not_established",
      "Obligation basis must name the payment arrangement it rests on.");
  }
  return { ok: true, mapRow };
}

/** Generate a tax document traceable to named ledger rows. */
export function generateTaxDocument(db, { ownerId, taxYear, formType, ledgerTxIds, obligation, correctsDocumentId = null, correctionReason = null } = {}) {
  ensureTaxCenterTables(db);
  const gate = obligationGate(obligation, formType);
  if (!gate.ok) return gate;
  if (!ownerId || !Number.isInteger(taxYear) || !formType) return { ok: false, error: "owner_year_form_required" };
  if (correctsDocumentId) {
    // D4: correction chain integrity also on the direct generate path.
    const original = db.prepare("SELECT * FROM tax_documents WHERE id = ?").get(correctsDocumentId);
    if (!original || original.owner_id !== ownerId) return { ok: false, error: "document_not_found" };
    if (original.status === "corrected"
      || db.prepare("SELECT 1 FROM tax_documents WHERE corrects_document_id = ?").get(correctsDocumentId)) {
      return { ok: false, error: "document_already_corrected", documentId: correctsDocumentId };
    }
  }
  const totals = ledgerTotalsFor(db, ownerId, ledgerTxIds, taxYear);
  if (!totals.ok) return totals;
  // R2/S2: duplicate issuance refused — a live document (generated /
  // delivered / acknowledged) for the same owner + tax year already
  // covering any named row would double-report that income, under
  // ANY form: the NEC-vs-MISC split is counsel's call, which is
  // exactly why one row must not land on both. The sanctioned path
  // over the same rows is correcting that live document
  // (correctsDocumentId names it, including a form-changing
  // correction); a corrected original no longer blocks, its live
  // correction does.
  const liveDocs = db.prepare(`SELECT * FROM tax_documents
    WHERE owner_id = ? AND tax_year = ? AND status != 'corrected'`)
    .all(ownerId, taxYear);
  for (const live of liveDocs) {
    if (correctsDocumentId && live.id === correctsDocumentId) continue;
    const covered = new Set(safeParse(live.ledger_tx_ids_json, []));
    const overlapping = totals.ledgerTxIds.filter((txId) => covered.has(txId));
    if (overlapping.length) {
      return {
        ok: false, error: "duplicate_tax_document_for_ledger_rows",
        existingDocumentId: live.id, existingFormType: live.form_type,
        overlappingLedgerTxIds: overlapping,
      };
    }
  }
  const id = uid("taxdoc");
  db.transaction(() => {
    db.prepare(`INSERT INTO tax_documents
      (id, owner_id, tax_year, form_type, responsible_party, obligation_basis, determined_by,
       ledger_tx_ids_json, totals_json, corrects_document_id, correction_reason, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, ownerId, taxYear, formType, obligation.responsibleParty, obligation.basis,
        obligation.determinedBy, JSON.stringify(totals.ledgerTxIds), JSON.stringify(totals.totals),
        correctsDocumentId, correctionReason, nowISO(), nowISO());
    documentEvent(db, id, "generated", ownerId, { formType, taxYear, ledgerTxIds: totals.ledgerTxIds, arrangement: obligation.arrangement });
    if (correctsDocumentId) {
      // Correction marks the original corrected on every path (the
      // direct generate path previously left both documents live).
      db.prepare("UPDATE tax_documents SET status = 'corrected', updated_at = ? WHERE id = ?")
        .run(nowISO(), correctsDocumentId);
      documentEvent(db, correctsDocumentId, "corrected", ownerId,
        { reason: correctionReason, correctedByDocumentId: id });
    }
  })();
  return { ok: true, document: shapeDocument(db.prepare("SELECT * FROM tax_documents WHERE id = ?").get(id)) };
}

function transitionDocument(db, { ownerId, documentId, from, to, action, fields = {}, details = {} }) {
  ensureTaxCenterTables(db);
  const row = db.prepare("SELECT * FROM tax_documents WHERE id = ?").get(documentId);
  if (!row || row.owner_id !== ownerId) return { ok: false, error: "document_not_found" };
  if (row.status !== from) return { ok: false, error: "invalid_document_transition", status: row.status, expected: from };
  const sets = ["status = ?", "updated_at = ?"];
  const params = [to, nowISO()];
  for (const [col, val] of Object.entries(fields)) { sets.push(`${col} = ?`); params.push(val); }
  db.transaction(() => {
    db.prepare(`UPDATE tax_documents SET ${sets.join(", ")} WHERE id = ?`).run(...params, documentId);
    documentEvent(db, documentId, action, ownerId, details);
  })();
  return { ok: true, document: shapeDocument(db.prepare("SELECT * FROM tax_documents WHERE id = ?").get(documentId)) };
}

export function deliverTaxDocument(db, { ownerId, documentId, channel = "secure_download" } = {}) {
  return transitionDocument(db, { ownerId, documentId, from: "generated", to: "delivered",
    action: "delivered", fields: { delivered_at: nowISO(), delivery_channel: channel }, details: { channel } });
}

export function acknowledgeTaxDocument(db, { ownerId, documentId } = {}) {
  return transitionDocument(db, { ownerId, documentId, from: "delivered", to: "acknowledged",
    action: "acknowledged", fields: { acknowledged_at: nowISO() } });
}

/** Correction: new document linked to the original; original preserved
 *  and marked corrected, change explained (§K.3). */
export function correctTaxDocument(db, { ownerId, documentId, reason, ledgerTxIds, obligation } = {}) {
  ensureTaxCenterTables(db);
  const original = db.prepare("SELECT * FROM tax_documents WHERE id = ?").get(documentId);
  if (!original || original.owner_id !== ownerId) return { ok: false, error: "document_not_found" };
  if (!reason) return { ok: false, error: "correction_reason_required" };
  // D4: one live correction per original — correct the live document,
  // never branch two corrections from the same original.
  if (original.status === "corrected"
    || db.prepare("SELECT 1 FROM tax_documents WHERE corrects_document_id = ?").get(documentId)) {
    return { ok: false, error: "document_already_corrected", documentId };
  }
  const gen = generateTaxDocument(db, {
    ownerId, taxYear: original.tax_year, formType: original.form_type,
    ledgerTxIds, obligation, correctsDocumentId: documentId, correctionReason: reason,
  });
  if (!gen.ok) return gen;
  // generateTaxDocument marked the original corrected + logged it.
  return gen;
}

export function listTaxDocuments(db, ownerId, { taxYear = null } = {}) {
  ensureTaxCenterTables(db);
  const rows = taxYear
    ? db.prepare("SELECT * FROM tax_documents WHERE owner_id = ? AND tax_year = ? ORDER BY created_at ASC, rowid ASC").all(ownerId, taxYear)
    : db.prepare("SELECT * FROM tax_documents WHERE owner_id = ? ORDER BY created_at ASC, rowid ASC").all(ownerId);
  return rows.map(shapeDocument);
}

export function addUnresolvedItem(db, { ownerId, taxYear, kind, details = {} } = {}) {
  ensureTaxCenterTables(db);
  if (!ownerId || !Number.isInteger(taxYear) || !kind) return { ok: false, error: "owner_year_kind_required" };
  const id = uid("unres");
  db.prepare(`INSERT INTO tax_unresolved_items (id, owner_id, tax_year, kind, details_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?)`).run(id, ownerId, taxYear, kind, JSON.stringify(details), nowISO());
  return { ok: true, item: { id, ownerId, taxYear, kind, details, status: "open" } };
}

export function resolveUnresolvedItem(db, { ownerId, itemId, resolution } = {}) {
  ensureTaxCenterTables(db);
  const r = db.prepare(`UPDATE tax_unresolved_items
    SET status = 'resolved', resolution = ?, resolved_at = ?
    WHERE id = ? AND owner_id = ? AND status = 'open'`).run(resolution || null, nowISO(), itemId, ownerId);
  if (r.changes === 0) return { ok: false, error: "unresolved_item_not_found" };
  return { ok: true };
}

const DEADLINES = Object.freeze([
  { item: "1099 recipient copies (general)", monthDay: "01-31", basis: "general_information_not_advice_counsel_pending" },
  { item: "1099 e-file (general)", monthDay: "03-31", basis: "general_information_not_advice_counsel_pending" },
  { item: "Individual return (general)", monthDay: "04-15", basis: "general_information_not_advice_counsel_pending" },
  { item: "Estimated taxes (general, quarterly)", monthDay: "01-15/04-15/06-15/09-15", basis: "general_information_not_advice_counsel_pending" },
]);

/**
 * Year-round Tax Center position (§K): ledger-derived income, missing
 * records, deadlines, unresolved queue, documents. Honest empty states.
 */
export function connectedAccountPayoutTotals(db, ownerId, { taxYear } = {}) {
  const year = Number.isInteger(taxYear) ? taxYear : new Date().getUTCFullYear();
  const from = `${year}-01-01`, to = `${year + 1}-01-01`;
  let accounts = [];
  try {
    accounts = db.prepare(`
      SELECT stripe_account_id, onboarding_complete, business_mcc
      FROM stripe_connected_accounts WHERE user_id = ?
      ORDER BY created_at, stripe_account_id
    `).all(ownerId);
  } catch {
    try {
      accounts = db.prepare(`
        SELECT stripe_account_id, onboarding_complete, NULL AS business_mcc
        FROM stripe_connected_accounts WHERE user_id = ?
      `).all(ownerId);
    } catch {
      return [];
    }
  }

  const totals = new Map(accounts.map((account) => [
    account.stripe_account_id,
    {
      stripeAccountId: account.stripe_account_id,
      onboardingComplete: Boolean(account.onboarding_complete),
      businessMcc: account.business_mcc || null,
      payoutCount: 0,
      grossCents: 0,
      feeCents: 0,
      netCents: 0,
    },
  ]));
  try {
    const notReversed = notReversedPredicate(db, "economy_ledger");
    const rows = db.prepare(`
      SELECT json_extract(metadata_json, '$.stripeAccountId') AS stripe_account_id,
        COUNT(*) AS payout_count,
        COALESCE(SUM(CAST(ROUND(amount * 100) AS INTEGER)), 0) AS gross_cents,
        COALESCE(SUM(CAST(ROUND(fee * 100) AS INTEGER)), 0) AS fee_cents,
        COALESCE(SUM(CAST(ROUND(net * 100) AS INTEGER)), 0) AS net_cents
      FROM economy_ledger
      WHERE type = 'WITHDRAWAL' AND status = 'complete'
        AND from_user_id = ?
        AND json_extract(metadata_json, '$.payoutStatus') = 'settled'
        AND json_extract(metadata_json, '$.stripeAccountId') IS NOT NULL
        AND created_at >= ? AND created_at < ?
        ${notReversed ? `AND ${notReversed}` : ""}
      GROUP BY json_extract(metadata_json, '$.stripeAccountId')
    `).all(ownerId, from, to);
    for (const row of rows) {
      const current = totals.get(row.stripe_account_id) || {
        stripeAccountId: row.stripe_account_id,
        onboardingComplete: false,
        businessMcc: null,
        payoutCount: 0, grossCents: 0, feeCents: 0, netCents: 0,
      };
      current.payoutCount = row.payout_count || 0;
      current.grossCents = row.gross_cents || 0;
      current.feeCents = row.fee_cents || 0;
      current.netCents = row.net_cents || 0;
      totals.set(row.stripe_account_id, current);
    }
  } catch {
    // Older/minimal ledgers do not carry payout metadata. The account rows
    // remain visible with honest zero totals instead of a fabricated total.
  }
  return [...totals.values()].map((row) => ({
    ...row,
    taxYear: year,
    basis: "settled Stripe Connect cash-out ledger rows; reversals excluded",
  }));
}

export function taxCenterPosition(db, ownerId, { taxYear } = {}) {
  ensureTaxCenterTables(db);
  const year = Number.isInteger(taxYear) ? taxYear : new Date().getUTCFullYear();
  const from = `${year}-01-01`, to = `${year + 1}-01-01`;
  const notReversed = notReversedPredicate(db, "economy_ledger");
  const incomeRow = db.prepare(`
    SELECT COALESCE(SUM(CAST(ROUND(net * 100) AS INTEGER)), 0) AS cents, COUNT(*) AS c
    FROM economy_ledger WHERE to_user_id = ? AND status = 'complete'
      AND created_at >= ? AND created_at < ?
      ${notReversed ? `AND ${notReversed}` : ""}
      AND ((type = 'MARKETPLACE_PURCHASE' AND from_user_id IS NULL) OR type = 'ROYALTY_PAYOUT')
  `).get(ownerId, from, to);
  const unresolved = db.prepare(
    "SELECT * FROM tax_unresolved_items WHERE owner_id = ? AND tax_year = ? AND status = 'open' ORDER BY created_at ASC",
  ).all(ownerId, year).map((r) => ({ id: r.id, kind: r.kind, details: safeParse(r.details_json), status: r.status }));
  const documents = listTaxDocuments(db, ownerId, { taxYear: year });
  const identity = taxIdentityStatus(db, ownerId);
  const missing = [];
  if (!identity.onFile) missing.push({ kind: "tax_identity_not_on_file", note: "collect only if W-9 necessity assessment requires it" });
  if (unresolved.length) missing.push({ kind: "unresolved_items_open", count: unresolved.length });
  if (documents.length === 0) missing.push({ kind: "no_tax_documents_generated", note: "forms issue only on established obligation" });
  missing.push({ kind: "expenses_not_in_economy_ledger", note: "expenses/cash/external activity must enter reconciliation (§K.5); books projection is the seam" });
  return {
    ok: true,
    ownerId, taxYear: year,
    income: {
      totalCents: incomeRow?.cents || 0, entries: incomeRow?.c || 0,
      basis: "ledger marketplace credit + royalty payout rows in tax year; taxes separate, never blended",
    },
    connectedAccountPayouts: connectedAccountPayoutTotals(db, ownerId, { taxYear: year }),
    documents,
    unresolved,
    missing,
    deadlines: DEADLINES.map((d) => ({ ...d, taxYear: year + (d.monthDay.startsWith("01") ? 1 : 0) })),
    responsibilityMap: REPORTING_RESPONSIBILITY_MAP,
    disclaimer: "Records infrastructure, not an accountant and no compliance guarantee; your obligations may differ.",
    policyVersion: POLICY_VERSION,
  };
}

// ── Accountant access ────────────────────────────────────────────────

export const ACCOUNTANT_SCOPES = Object.freeze(["tax_center_read"]);

export function grantAccountantAccess(db, { ownerId, accountantId, expiresAt, scope = "tax_center_read" } = {}) {
  ensureTaxCenterTables(db);
  if (!ownerId || !accountantId) return { ok: false, error: "owner_and_accountant_required" };
  if (!expiresAt || Number.isNaN(Date.parse(expiresAt))) return { ok: false, error: "invalid_expires_at" };
  // D7: scope is a real grant dimension — unknown scopes refuse at
  // grant time and are denied at view time (legacy rows included).
  if (!ACCOUNTANT_SCOPES.includes(scope)) return { ok: false, error: "invalid_accountant_scope", scope };
  const id = uid("acct");
  db.prepare(`INSERT INTO accountant_access (id, owner_id, accountant_id, scope, expires_at, granted_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).run(id, ownerId, accountantId, scope, expiresAt, ownerId, nowISO());
  return { ok: true, grant: { id, ownerId, accountantId, scope, expiresAt } };
}

/**
 * Revoke accountant access (D7). Revoking one grant revokes every
 * live grant for that owner+accountant pair, so an older grant can
 * never resurrect access. { accountantId, all: true } revokes the
 * pair directly. Returns the number revoked.
 */
export function revokeAccountantAccess(db, { ownerId, grantId = null, accountantId = null, all = false } = {}) {
  ensureTaxCenterTables(db);
  let targetAccountantId = accountantId;
  if (grantId) {
    const grant = db.prepare("SELECT * FROM accountant_access WHERE id = ? AND owner_id = ?").get(grantId, ownerId);
    if (!grant) return { ok: false, error: "grant_not_found" };
    targetAccountantId = grant.accountant_id;
  }
  if (!targetAccountantId) return { ok: false, error: "grant_not_found" };
  const r = db.prepare(`UPDATE accountant_access SET revoked_at = ?
    WHERE owner_id = ? AND accountant_id = ? AND revoked_at IS NULL`)
    .run(nowISO(), ownerId, targetAccountantId);
  if (r.changes === 0 && !all) return { ok: false, error: "grant_not_found" };
  return { ok: true, revoked: r.changes, accountantId: targetAccountantId };
}

/** Owner's grant list (D7): every grant discoverable, live or revoked. */
export function listAccountantGrants(db, ownerId) {
  ensureTaxCenterTables(db);
  return db.prepare(`SELECT * FROM accountant_access WHERE owner_id = ?
    ORDER BY created_at ASC, rowid ASC`).all(ownerId).map((g) => ({
    id: g.id, ownerId: g.owner_id, accountantId: g.accountant_id, scope: g.scope,
    expiresAt: g.expires_at, grantedBy: g.granted_by, revokedAt: g.revoked_at,
    createdAt: g.created_at,
  }));
}

function logAccountantAccess(db, ownerId, accountantId, outcome, details = {}) {
  db.prepare(`INSERT INTO accountant_access_log (id, owner_id, accountant_id, outcome, details_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?)`).run(uid("aalog"), ownerId, accountantId, outcome, JSON.stringify(details), nowISO());
}

export function accountantAccessLog(db, ownerId) {
  ensureTaxCenterTables(db);
  return db.prepare("SELECT * FROM accountant_access_log WHERE owner_id = ? ORDER BY created_at ASC, rowid ASC")
    .all(ownerId).map((r) => ({ ...r, details: safeParse(r.details_json) }));
}

/** Read-only accountant view; expiry/revocation enforced; always logged.
 *  Never includes tax identity payload or mask. */
export function accountantView(db, { ownerId, accountantId, taxYear } = {}) {
  ensureTaxCenterTables(db);
  const grant = db.prepare(`SELECT * FROM accountant_access
    WHERE owner_id = ? AND accountant_id = ? AND revoked_at IS NULL
    ORDER BY created_at DESC, rowid DESC LIMIT 1`).get(ownerId, accountantId);
  if (!grant) {
    logAccountantAccess(db, ownerId, accountantId, "denied_no_grant");
    return { ok: false, error: "accountant_access_not_granted" };
  }
  if (Date.parse(grant.expires_at) <= Date.now()) {
    logAccountantAccess(db, ownerId, accountantId, "denied_expired", { grantId: grant.id });
    return { ok: false, error: "accountant_access_expired" };
  }
  if (!ACCOUNTANT_SCOPES.includes(grant.scope)) {
    logAccountantAccess(db, ownerId, accountantId, "denied_scope", { grantId: grant.id, scope: grant.scope });
    return { ok: false, error: "accountant_scope_not_granted", scope: grant.scope };
  }
  logAccountantAccess(db, ownerId, accountantId, "granted", { grantId: grant.id, scope: grant.scope });
  return {
    ok: true, readOnly: true, scope: grant.scope, expiresAt: grant.expires_at,
    position: taxCenterPosition(db, ownerId, { taxYear }),
  };
}

// ── W-9 necessity + isolated identity store ─────────────────────────

/**
 * W-9 necessity design shape: collect only when Concord is the payer
 * with a reporting-obligation candidate. Marketplace/independent
 * Stripe arrangements report through Stripe — collecting there would
 * be unnecessary sensitive-data collection (§J.2/§K.4).
 */
export function assessW9Necessity({ arrangement, paymentType = null, amountCentsYtd = 0 } = {}) {
  if (arrangement === "concord_pays_creator") {
    return {
      decision: "collect_when_obligation_confirmed",
      status: "counsel_pending",
      arrangement, paymentType, amountCentsYtd,
      basis: "Concord-as-payer reporting candidate; collect at obligation confirmation, never before necessity",
      storeShape: "isolated_envelope_encrypted_masked_agent_excluded",
    };
  }
  return {
    decision: "do_not_collect",
    status: "counsel_pending",
    arrangement, paymentType, amountCentsYtd,
    basis: "reporting runs through Stripe/business in this arrangement; Concord collecting a tax ID would be unnecessary",
    storeShape: "none",
  };
}

export function collectTaxIdentity(db, { ownerId, arrangement, paymentType = null, amountCentsYtd = 0, taxId, legalName = null } = {}) {
  ensureTaxCenterTables(db);
  // D8: necessity is derived HERE from the arrangement — a
  // caller-supplied necessity object is ignored, never trusted.
  const necessity = assessW9Necessity({ arrangement, paymentType, amountCentsYtd });
  if (necessity.decision !== "collect_when_obligation_confirmed") {
    return { ok: false, error: "collection_not_necessary", necessity };
  }
  if (!ownerId || !taxId) return { ok: false, error: "owner_and_tax_id_required" };
  if (!envelopeEncryptionConfigured()) {
    return { ok: false, error: "tax_identity_store_not_configured",
      detail: "Sealed-envelope key not configured; collection fenced, nothing stored plaintext." };
  }
  const payload = JSON.stringify({ taxId, legalName });
  const encrypted = encryptWishes(payload, `tax_identity:${ownerId}`);
  if (!encrypted) return { ok: false, error: "tax_identity_store_not_configured" };
  const digits = String(taxId).replace(/\D/g, "");
  const mask = `***-**-${digits.slice(-4).padStart(4, "*")}`;
  db.prepare(`INSERT INTO tax_identity_store (id, owner_id, encrypted_payload, mask, necessity_basis, agent_access, collected_at)
    VALUES (?, ?, ?, ?, ?, 'excluded', ?)
    ON CONFLICT(owner_id) DO UPDATE SET encrypted_payload = excluded.encrypted_payload,
      mask = excluded.mask, necessity_basis = excluded.necessity_basis, collected_at = excluded.collected_at`)
    .run(uid("taxid"), ownerId, encrypted, mask, necessity.basis || "w9_necessity", nowISO());
  return { ok: true, mask, agentAccess: "excluded" };
}

/** Status only — payload is never returned by any read path here. */
export function taxIdentityStatus(db, ownerId) {
  ensureTaxCenterTables(db);
  const row = db.prepare("SELECT mask, agent_access, collected_at FROM tax_identity_store WHERE owner_id = ?").get(ownerId);
  if (!row) return { onFile: false, mask: null, agentAccess: "excluded" };
  return { onFile: true, mask: row.mask, agentAccess: row.agent_access, collectedAt: row.collected_at };
}
