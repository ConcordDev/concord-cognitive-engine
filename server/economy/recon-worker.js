// economy/recon-worker.js
// Reconciliation worker (ledger <-> Stripe), fraud reserve,
// velocity limits, deposit/withdrawal controls, observability dashboard
// data layer. Chain:
// (GMV -> gross revenue -> contribution -> distributable -> allocation
// -> cash). Stripe side is test fixtures / event shapes only here — no
// keys, no live calls, money OFF. Diffs are NAMED, never silently
// absorbed; duplicate events are idempotent; out-of-order refunds park
// until their settlement arrives, then resolve.

import { randomUUID } from "crypto";
import { recordTransactionBatch, generateTxId, notReversedPredicate } from "./ledger.js";
import { getBalance, CREDIT_ROW_PREDICATE } from "./balances.js";
import { PLATFORM_ACCOUNT_ID, TREASURY_ACCOUNT_ID, FRAUD_RESERVE_ACCOUNT_ID } from "./fees.js";
import { ECONOMIC_POLICY, POLICY_VERSION } from "./policy-registry.js";
import { distributableFeeProfit, treasuryAudit } from "./treasury-ops.js";

const uid = (p) => `${p}_` + randomUUID().replace(/-/g, "").slice(0, 16);
const nowISO = () => new Date().toISOString().replace("T", " ").replace("Z", "");
const isAdmin = (actor) => Boolean(actor && actor.id && actor.role === "admin");
const safeParse = (s) => { try { return JSON.parse(s); } catch { return {}; } };

export function ensureReconTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS stripe_recon_events (
      id TEXT PRIMARY KEY, stripe_event_id TEXT UNIQUE NOT NULL,
      event_type TEXT NOT NULL, object_id TEXT, amount_cents INTEGER,
      currency TEXT, ledger_ref_id TEXT,
      status TEXT NOT NULL CHECK(status IN ('matched','diff','parked_out_of_order','duplicate')),
      details_json TEXT NOT NULL DEFAULT '{}',
      received_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS recon_diffs (
      id TEXT PRIMARY KEY, dedupe_key TEXT UNIQUE NOT NULL, kind TEXT NOT NULL,
      stripe_event_id TEXT, ledger_tx_id TEXT, ledger_ref_id TEXT,
      expected_cents INTEGER, actual_cents INTEGER,
      details_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','resolved')),
      resolved_by TEXT, resolved_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS risk_holds (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, reason TEXT NOT NULL,
      placed_by TEXT NOT NULL, released_by TEXT, released_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')));
  `);
}

function recordDiff(db, { kind, stripeEventId = null, ledgerTxId = null, ledgerRefId = null, expectedCents = null, actualCents = null, details = {} }) {
  const dedupeKey = `${kind}:${stripeEventId || ""}:${ledgerTxId || ""}:${ledgerRefId || ""}`;
  const prior = db.prepare("SELECT * FROM recon_diffs WHERE dedupe_key = ?").get(dedupeKey);
  if (prior) {
    if (prior.status === "resolved") {
      db.prepare("UPDATE recon_diffs SET status = 'open', resolved_by = NULL, resolved_at = NULL WHERE id = ?").run(prior.id);
    }
    return db.prepare("SELECT * FROM recon_diffs WHERE id = ?").get(prior.id);
  }
  const id = uid("diff");
  db.prepare(`INSERT INTO recon_diffs
    (id, dedupe_key, kind, stripe_event_id, ledger_tx_id, ledger_ref_id, expected_cents, actual_cents, details_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, dedupeKey, kind, stripeEventId, ledgerTxId, ledgerRefId, expectedCents, actualCents, JSON.stringify(details), nowISO());
  return db.prepare("SELECT * FROM recon_diffs WHERE id = ?").get(id);
}

export function openReconDiffs(db, { limit = 500 } = {}) {
  ensureReconTables(db);
  return db.prepare("SELECT * FROM recon_diffs WHERE status = 'open' ORDER BY created_at ASC, rowid ASC LIMIT ?")
    .all(limit).map((d) => ({ ...d, details: safeParse(d.details_json) }));
}

const REFUND_EVENT_TYPES = new Set(["charge.refunded", "refund.created", "charge.dispute.created"]);
// D3: only known settlement shapes can match a ledger row. Any other
// event type carrying a matching ref+amount is a named diff, never a
// matched verdict.
const SETTLEMENT_EVENT_TYPES = new Set([
  "checkout.session.completed", "payment_intent.succeeded", "charge.succeeded",
  "invoice.payment_succeeded", "invoice.paid", "transfer.created", "payout.paid",
]);

function eventAmountCents(obj) {
  for (const k of ["amount_total", "amount_refunded", "amount"]) {
    if (Number.isInteger(obj?.[k])) return obj[k];
  }
  return null;
}

/**
 * Validate one event against its ledger rows (D3). Returns
 * { status: "matched" } or { status: "diff", kind, expectedCents }.
 * Refunds/disputes are bounded by the ledger gross (cumulatively over
 * already-matched refunds for the ref); settlements must equal it;
 * amount-less and unsupported-type events never match.
 */
function validateReconEvent(db, { eventType, amountCents, currency, ledgerRefId, ledgerRows, excludeEventId = null }) {
  const expectedCents = ledgerRows.length
    ? Math.max(...ledgerRows.map((r) => Math.round(r.amount * 100))) : null;
  if (!REFUND_EVENT_TYPES.has(eventType) && !SETTLEMENT_EVENT_TYPES.has(eventType)) {
    return { status: "diff", kind: "unsupported_event_type", expectedCents };
  }
  if (amountCents === null || amountCents === undefined) {
    return { status: "diff", kind: "missing_event_amount", expectedCents };
  }
  if (!Number.isInteger(amountCents) || amountCents <= 0) {
    return { status: "diff", kind: "invalid_event_amount", expectedCents };
  }
  if (currency && currency.toLowerCase() !== "usd") {
    return { status: "diff", kind: "currency_mismatch", expectedCents };
  }
  if (REFUND_EVENT_TYPES.has(eventType)) {
    const priorRefunds = db.prepare(`SELECT COALESCE(SUM(amount_cents), 0) AS cents
      FROM stripe_recon_events WHERE ledger_ref_id = ? AND status = 'matched'
        AND event_type IN ('charge.refunded','refund.created','charge.dispute.created')
        AND stripe_event_id IS NOT ?`).get(ledgerRefId, excludeEventId)?.cents || 0;
    if (priorRefunds + amountCents > expectedCents) {
      return { status: "diff", kind: "refund_exceeds_ledger_amount", expectedCents, priorRefundsCents: priorRefunds };
    }
    return { status: "matched", expectedCents };
  }
  if (amountCents !== expectedCents) {
    return { status: "diff", kind: "amount_mismatch", expectedCents };
  }
  return { status: "matched", expectedCents };
}

function ledgerRowsForRef(db, ledgerRefId) {
  return ledgerRefId
    ? db.prepare("SELECT * FROM economy_ledger WHERE ref_id = ? AND status = 'complete'").all(ledgerRefId)
    : [];
}

/**
 * Re-evaluate parked out-of-order and missing-ledger events whose
 * ledger side has since arrived (D3): valid ones match and their
 * diffs resolve; invalid ones become named diffs. Returns count
 * resolved to matched.
 * R3 (Phase 3 Audit 2): amount-class diffs (amount_mismatch,
 * refund_exceeds_ledger_amount, ...) are re-validated too — when the
 * event now validates matched, ALL its open event diffs resolve (the
 * queue never keeps a false open the event record contradicts); when
 * it still diffs under a different kind, the old kind is superseded
 * by the specific current diff.
 */
function resolveArrivedReconEvents(db) {
  let resolved = 0;
  const pending = db.prepare(`SELECT * FROM stripe_recon_events
    WHERE status IN ('parked_out_of_order','diff') AND ledger_ref_id IS NOT NULL
    ORDER BY received_at ASC, rowid ASC`).all();
  for (const ev of pending) {
    const rows = ledgerRowsForRef(db, ev.ledger_ref_id);
    if (rows.length === 0) continue;
    const verdict = validateReconEvent(db, {
      eventType: ev.event_type, amountCents: ev.amount_cents, currency: ev.currency,
      ledgerRefId: ev.ledger_ref_id, ledgerRows: rows, excludeEventId: ev.stripe_event_id,
    });
    if (verdict.status === "matched") {
      if (ev.status !== "matched") {
        db.prepare("UPDATE stripe_recon_events SET status = 'matched' WHERE id = ?").run(ev.id);
        resolved++;
      }
      // R3: matched now — every open diff naming this event is a
      // false open and resolves, amount-class kinds included.
      db.prepare(`UPDATE recon_diffs SET status = 'resolved', resolved_by = 'recon_worker', resolved_at = ?
        WHERE stripe_event_id = ? AND status = 'open'`)
        .run(nowISO(), ev.stripe_event_id);
    } else {
      // Ledger side arrived but the event does not validate: any
      // prior diff kind for this event is superseded by the specific
      // current named diff.
      if (ev.status === "parked_out_of_order") {
        db.prepare("UPDATE stripe_recon_events SET status = 'diff' WHERE id = ?").run(ev.id);
      }
      db.prepare(`UPDATE recon_diffs SET status = 'resolved', resolved_by = 'recon_worker', resolved_at = ?
        WHERE stripe_event_id = ? AND kind IS NOT ? AND status = 'open'`)
        .run(nowISO(), ev.stripe_event_id, verdict.kind);
      recordDiff(db, { kind: verdict.kind, stripeEventId: ev.stripe_event_id, ledgerRefId: ev.ledger_ref_id,
        expectedCents: verdict.expectedCents, actualCents: ev.amount_cents, details: { eventType: ev.event_type } });
    }
  }
  return resolved;
}

/**
 * Ingest one Stripe event (fixture shape = real webhook shape).
 * Matching key: metadata.ledgerRefId -> economy_ledger.ref_id.
 * Duplicate event id -> duplicate, nothing written twice.
 * Refund/dispute before its settlement ledger row exists -> parked
 * with a named diff; resolved when the settlement arrives (ingest or
 * sweep re-evaluation).
 */
export function ingestStripeEvent(db, event) {
  ensureReconTables(db);
  if (!event?.id || !event?.type) return { ok: false, error: "invalid_stripe_event" };
  const prior = db.prepare("SELECT * FROM stripe_recon_events WHERE stripe_event_id = ?").get(event.id);
  if (prior) return { ok: true, status: "duplicate", event: prior };

  const obj = event.data?.object || {};
  const ledgerRefId = obj.metadata?.ledgerRefId || obj.metadata?.refundOfRefId || null;
  const amountCents = eventAmountCents(obj);
  const currency = obj.currency || null;
  const isRefund = REFUND_EVENT_TYPES.has(event.type);
  const ledgerRows = ledgerRowsForRef(db, ledgerRefId);

  let status;
  const diffs = [];
  if (!ledgerRefId) {
    status = "diff";
    diffs.push(recordDiff(db, { kind: "unmatched_stripe_event_no_ledger_ref", stripeEventId: event.id, actualCents: amountCents, details: { eventType: event.type, objectId: obj.id || null } }));
  } else if (ledgerRows.length === 0 && isRefund && amountCents !== null && amountCents > 0) {
    status = "parked_out_of_order";
    diffs.push(recordDiff(db, { kind: "out_of_order_refund_before_settlement", stripeEventId: event.id, ledgerRefId, actualCents: amountCents, details: { eventType: event.type } }));
  } else if (ledgerRows.length === 0 && (isRefund || SETTLEMENT_EVENT_TYPES.has(event.type))
    && amountCents !== null && amountCents > 0) {
    status = "diff";
    diffs.push(recordDiff(db, { kind: "missing_ledger_entry", stripeEventId: event.id, ledgerRefId, actualCents: amountCents, details: { eventType: event.type, objectId: obj.id || null } }));
  } else {
    const verdict = validateReconEvent(db, {
      eventType: event.type, amountCents, currency, ledgerRefId, ledgerRows, excludeEventId: event.id,
    });
    status = verdict.status;
    if (status === "diff") {
      diffs.push(recordDiff(db, { kind: verdict.kind, stripeEventId: event.id, ledgerRefId,
        expectedCents: verdict.expectedCents, actualCents: amountCents,
        details: { eventType: event.type, objectId: obj.id || null, currency } }));
    }
  }

  const id = uid("sre");
  db.prepare(`INSERT INTO stripe_recon_events
    (id, stripe_event_id, event_type, object_id, amount_cents, currency, ledger_ref_id, status, details_json, received_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, event.id, event.type, obj.id || null, amountCents, currency, ledgerRefId, status,
      JSON.stringify({ diffKinds: diffs.map((d) => d.kind) }), nowISO());

  // A matched settlement may un-park earlier refunds for the ref —
  // re-validated, never blindly matched.
  if (status === "matched" && ledgerRefId) resolveArrivedReconEvents(db);
  return { ok: true, status, diffs, ledgerRefId, amountCents };
}

/**
 * Reconciliation sweep (admin): ingest any supplied fixture events,
 * then find complete ledger rows that claim a Stripe origin
 * (stripe_checkout:* refs / stripe metadata) with no matched Stripe
 * event — named ledger_without_stripe_event diffs, deduped.
 */
export function runStripeReconciliation(db, { actor, events = [] } = {}) {
  if (!isAdmin(actor)) return { ok: false, error: "admin_required" };
  ensureReconTables(db);
  const ingested = events.map((e) => ingestStripeEvent(db, e));
  // D3: parked/missing-ledger events resolve when the ledger side has
  // arrived, even without a new Stripe event.
  resolveArrivedReconEvents(db);
  // R3: malformed metadata_json is a named diff, never a sweep crash
  // (unguarded json_extract threw and produced no diffs at all).
  const malformed = db.prepare(`
    SELECT id, ref_id, amount FROM economy_ledger
    WHERE status = 'complete' AND metadata_json IS NOT NULL
      AND NOT json_valid(metadata_json)`).all();
  for (const row of malformed) {
    recordDiff(db, {
      kind: "ledger_metadata_malformed", ledgerTxId: row.id, ledgerRefId: row.ref_id || null,
      expectedCents: Math.round(row.amount * 100),
      details: { basis: "ledger row metadata_json is not valid JSON; Stripe claim cannot be read from it" },
    });
  }
  // A malformed-metadata diff resolves if the row is repaired/gone.
  db.prepare(`UPDATE recon_diffs SET status = 'resolved', resolved_by = 'recon_worker', resolved_at = ?
    WHERE kind = 'ledger_metadata_malformed' AND status = 'open'
      AND NOT EXISTS (SELECT 1 FROM economy_ledger l
        WHERE l.id = recon_diffs.ledger_tx_id AND l.status = 'complete'
          AND l.metadata_json IS NOT NULL AND NOT json_valid(l.metadata_json))`)
    .run(nowISO());
  const claimed = db.prepare(`
    SELECT id, ref_id, amount FROM economy_ledger
    WHERE status = 'complete' AND (
      ref_id LIKE 'stripe_checkout:%'
      OR (json_valid(metadata_json) AND (
        json_extract(metadata_json, '$.stripeSessionId') IS NOT NULL
        OR json_extract(metadata_json, '$.stripePaymentIntentId') IS NOT NULL)))
  `).all();
  for (const row of claimed) {
    if (!row.ref_id) {
      // D3: a Stripe-claimed row with no ref can never match — named,
      // never silently skipped.
      recordDiff(db, {
        kind: "ledger_stripe_claim_missing_ref", ledgerTxId: row.id, ledgerRefId: null,
        expectedCents: Math.round(row.amount * 100),
        details: { basis: "ledger row claims Stripe origin but ref_id is null; no event can match it" },
      });
      continue;
    }
    // A matched refund does not prove the settlement event arrived:
    // only a matched settlement-type event satisfies the claim.
    const matched = db.prepare(
      `SELECT 1 FROM stripe_recon_events WHERE ledger_ref_id = ? AND status = 'matched'
        AND event_type IN (${[...SETTLEMENT_EVENT_TYPES].map((t) => `'${t}'`).join(",")})`,
    ).get(row.ref_id);
    if (matched) {
      // D3: the missing side arrived — the open diff resolves.
      db.prepare(`UPDATE recon_diffs SET status = 'resolved', resolved_by = 'recon_worker', resolved_at = ?
        WHERE kind = 'ledger_without_stripe_event' AND ledger_tx_id = ? AND status = 'open'`)
        .run(nowISO(), row.id);
    } else {
      recordDiff(db, {
        kind: "ledger_without_stripe_event", ledgerTxId: row.id, ledgerRefId: row.ref_id,
        expectedCents: Math.round(row.amount * 100),
        details: { basis: "ledger row claims Stripe origin, no matched Stripe event ingested" },
      });
    }
  }
  const diffs = openReconDiffs(db);
  treasuryAudit(db, { entity: "stripe_reconciliation", entityId: uid("run"), action: "sweep", actor: actor.id,
    details: { ingested: ingested.length, openDiffs: diffs.length } });
  return { ok: true, ingested, diffs, policyVersion: POLICY_VERSION };
}

/** Fraud reserve contribution from platform fee balance only. */
export function contributeFraudReserve(db, { actor, amountCents, sourceTxId } = {}) {
  if (!isAdmin(actor)) return { ok: false, error: "admin_required" };
  if (!Number.isInteger(amountCents) || amountCents <= 0) return { ok: false, error: "invalid_amount_cents" };
  if (!sourceTxId) return { ok: false, error: "missing_source_tx_id" };
  const refId = `fraud_reserve:${sourceTxId}`;
  const prior = db.prepare("SELECT id, amount FROM economy_ledger WHERE ref_id = ?").get(refId);
  if (prior) {
    if (Math.round(prior.amount * 100) !== amountCents) {
      return { ok: false, error: "idempotent_param_mismatch", sourceTxId, priorAmountCents: Math.round(prior.amount * 100) };
    }
    return { ok: true, idempotent: true, balanceCents: fraudReserveBalance(db).balanceCents };
  }
  const platformCents = Math.round(getBalance(db, PLATFORM_ACCOUNT_ID).balance * 100);
  if (amountCents > platformCents) {
    return { ok: false, error: "contribution_exceeds_platform_balance", platformCents, amountCents };
  }
  db.transaction(() => {
    recordTransactionBatch(db, [{
      id: generateTxId(), type: "FEE", from: PLATFORM_ACCOUNT_ID, to: FRAUD_RESERVE_ACCOUNT_ID,
      amount: amountCents / 100, fee: 0, net: amountCents / 100, status: "complete", refId,
      metadata: { role: "fraud_reserve_contribution", sourceTxId, basis: ECONOMIC_POLICY.risk.fraudReserveBasis },
    }]);
    treasuryAudit(db, { entity: "fraud_reserve", entityId: sourceTxId, action: "contribution", actor: actor.id, details: { amountCents } });
  })();
  return { ok: true, balanceCents: fraudReserveBalance(db).balanceCents, policyVersion: POLICY_VERSION };
}

export function fraudReserveBalance(db) {
  return {
    account: FRAUD_RESERVE_ACCOUNT_ID,
    balanceCents: Math.round(getBalance(db, FRAUD_RESERVE_ACCOUNT_ID).balance * 100),
    basis: ECONOMIC_POLICY.risk.fraudReserveBasis,
  };
}

/** Velocity check over the policy window (operational defaults). */
export function checkVelocity(db, { userId, action, amountCents = 0 } = {}) {
  const limit = ECONOMIC_POLICY.risk.velocity[action];
  if (!limit) return { ok: false, error: "unknown_velocity_action" };
  if (!userId) return { ok: false, error: "user_id_required" };
  const windowStart = `-${limit.windowHours} hours`;
  let count = 0, totalCents = 0;
  if (action === "withdrawal") {
    try {
      const row = db.prepare(`SELECT COUNT(*) AS c, COALESCE(SUM(CAST(ROUND(amount * 100) AS INTEGER)), 0) AS cents
        FROM economy_withdrawals WHERE user_id = ? AND created_at >= datetime('now', ?)
          AND status IN ('pending','approved','processing','complete')`).get(userId, windowStart);
      count = row?.c || 0; totalCents = row?.cents || 0;
    } catch { /* withdrawals table absent on minimal builds */ }
  } else if (action === "deposit") {
    // The checkout-session row is the rolling control record for both open
    // and completed deposits. Counting only settled TOKEN_PURCHASE rows
    // lets a user create repeated/parallel checkouts before any webhook
    // lands, and double-counting sessions plus ledger rows overstates usage
    // after settlement. Expired sessions stop counting, just like the hard
    // per-day cap in createCheckoutSession().
    let row;
    try {
      row = db.prepare(`SELECT COUNT(*) AS c,
          COALESCE(SUM(CAST(ROUND(coins * 100) AS INTEGER)), 0) AS cents
        FROM coin_checkout_sessions
        WHERE user_id = ? AND status != 'expired'
          AND created_at >= datetime('now', ?)`).get(userId, windowStart);
    } catch {
      // Minimal/older databases without checkout-session storage retain the
      // settled-ledger fallback; production migrations create the table.
      row = db.prepare(`SELECT COUNT(*) AS c, COALESCE(SUM(CAST(ROUND(amount * 100) AS INTEGER)), 0) AS cents
        FROM economy_ledger WHERE type = 'TOKEN_PURCHASE' AND to_user_id = ? AND status = 'complete'
          AND created_at >= datetime('now', ?)`).get(userId, windowStart);
    }
    count = row?.c || 0; totalCents = row?.cents || 0;
  }
  const exceeded = count >= limit.maxCount || totalCents + amountCents > limit.maxAmountCents;
  return {
    ok: !exceeded,
    ...(exceeded ? { error: "velocity_limit_exceeded" } : {}),
    action, windowHours: limit.windowHours,
    count, totalCents, maxCount: limit.maxCount, maxAmountCents: limit.maxAmountCents,
    basis: ECONOMIC_POLICY.risk.status,
  };
}

export function placeRiskHold(db, { actor, userId, reason } = {}) {
  if (!isAdmin(actor)) return { ok: false, error: "admin_required" };
  if (!userId || !reason) return { ok: false, error: "user_id_and_reason_required" };
  ensureReconTables(db);
  const id = uid("hold");
  db.prepare("INSERT INTO risk_holds (id, user_id, reason, placed_by, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(id, userId, reason, actor.id, nowISO());
  treasuryAudit(db, { entity: "risk_hold", entityId: id, action: "placed", actor: actor.id, details: { userId, reason } });
  return { ok: true, id };
}

export function releaseRiskHold(db, { actor, holdId } = {}) {
  if (!isAdmin(actor)) return { ok: false, error: "admin_required" };
  ensureReconTables(db);
  const r = db.prepare("UPDATE risk_holds SET released_by = ?, released_at = ? WHERE id = ? AND released_at IS NULL")
    .run(actor.id, nowISO(), holdId);
  if (r.changes === 0) return { ok: false, error: "hold_not_found_or_released" };
  treasuryAudit(db, { entity: "risk_hold", entityId: holdId, action: "released", actor: actor.id, details: {} });
  return { ok: true };
}

/** Active risk hold for a user, or null (production paths re-check). */
export function riskHoldFor(db, userId) {
  ensureReconTables(db);
  return db.prepare("SELECT * FROM risk_holds WHERE user_id = ? AND released_at IS NULL ORDER BY created_at DESC LIMIT 1").get(userId) || null;
}

/**
 * Deposit control: velocity + risk hold + the deposit slot quoted
 * for transparency (never settled at: settleAtCandidate false).
 */
export function evaluateDepositControl(db, { userId, amountCents, method = null } = {}) {
  if (!Number.isInteger(amountCents) || amountCents <= 0) return { ok: false, error: "invalid_amount_cents" };
  const cand = ECONOMIC_POLICY.depositCandidate;
  const feeCents = Math.round(amountCents * cand.rate) + Math.round(cand.fixedFee * 100);
  const velocity = checkVelocity(db, { userId, action: "deposit", amountCents });
  const hold = riskHoldFor(db, userId);
  return {
    ok: velocity.ok && !hold,
    ...(hold ? { error: "risk_hold" } : velocity.ok ? {} : { error: velocity.error }),
    method,
    candidate: {
      status: cand.status, settleAtCandidate: cand.settleAtCandidate,
      rate: cand.rate, fixedFee: cand.fixedFee, feeCents,
      totalCents: amountCents + feeCents,
    },
    velocity,
    basis: "deposit fee is a candidate slot only, not an approved parameter; quoted for transparency, never settled at",
    policyVersion: POLICY_VERSION,
  };
}

/** Withdrawal control: 15-coin minimum + velocity + risk hold.
 *  Earned-only/hold enforcement stays in withdrawals.js. */
export function evaluateWithdrawalControl(db, { userId, amountCents } = {}) {
  if (!Number.isInteger(amountCents) || amountCents <= 0) return { ok: false, error: "invalid_amount_cents" };
  const minimumCents = Math.round(ECONOMIC_POLICY.cashOut.minimum * 100);
  if (amountCents < minimumCents) return { ok: false, error: "below_minimum", minimumCents };
  const hold = riskHoldFor(db, userId);
  if (hold) return { ok: false, error: "risk_hold", holdId: hold.id, reason: hold.reason };
  const velocity = checkVelocity(db, { userId, action: "withdrawal", amountCents });
  if (!velocity.ok) return { ok: false, error: velocity.error, velocity };
  return { ok: true, velocity, policyVersion: POLICY_VERSION };
}

const cents = (db, sql, params = []) => db.prepare(sql).get(...params)?.cents || 0;

/**
 * Observability dashboard data layer (admin-only). Every figure is
 * ledger-derived with its basis named; inputs Concord does not hold
 * (processor costs, segregated cash) are honest nulls, never invented.
 * Chain: GMV -> gross fee revenue -> contribution ->
 * distributable -> allocation -> cash.
 */
export function economyDashboard(db, {
  actor, from = null, to = null, processorCostsCents = null,
  concordBorneRefundsCents = 0, concordBorneChargebacksCents = 0,
  fraudReserveContributionCents = 0, segregatedCashCents = null,
} = {}) {
  if (!isAdmin(actor)) return { ok: false, error: "admin_required" };
  // R4 (Phase 3 Audit 2): invalid inputs refuse with an honest error.
  // Negative/float/NaN processor costs previously returned ok:true
  // with gross/distributable absent and a basis claimed for a figure
  // never computed; NaN segregated cash reported null under a
  // segregated_cash_input basis. Null = not supplied (honest null
  // chain); anything else must be integer cents >= 0.
  if (processorCostsCents !== null && processorCostsCents !== undefined
    && (!Number.isInteger(processorCostsCents) || processorCostsCents < 0)) {
    return { ok: false, error: "invalid_processorCostsCents" };
  }
  for (const [k, v] of Object.entries({ concordBorneRefundsCents, concordBorneChargebacksCents, fraudReserveContributionCents })) {
    if (!Number.isInteger(v) || v < 0) return { ok: false, error: `invalid_${k}` };
  }
  if (segregatedCashCents !== null && segregatedCashCents !== undefined
    && (!Number.isInteger(segregatedCashCents) || segregatedCashCents < 0)) {
    return { ok: false, error: "invalid_segregatedCashCents" };
  }
  ensureReconTables(db);
  const period = [];
  const params = [];
  if (from) { period.push("created_at >= ?"); params.push(from); }
  if (to) { period.push("created_at < ?"); params.push(to); }
  const P = period.length ? `AND ${period.join(" AND ")}` : "";

  // D2: reversal-aware aggregates. A sale group (shared ref_id) with
  // any leg reversed is unwound: GMV and creator proceeds exclude it.
  // Reversed originals stay status='complete' (append-only), so the
  // status history is the exclusion source.
  const notReversed = notReversedPredicate(db, "economy_ledger");
  const NR = notReversed ? `AND ${notReversed}` : "";
  let groupNotReversed = "";
  try {
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='economy_ledger_status_history'").get()) {
      groupNotReversed = `AND NOT EXISTS (SELECT 1 FROM economy_ledger g
        JOIN economy_ledger_status_history h ON h.ledger_id = g.id AND h.to_status = 'reversed'
        WHERE g.id = economy_ledger.id
          OR (economy_ledger.ref_id IS NOT NULL AND g.ref_id = economy_ledger.ref_id))`;
    }
  } catch { groupNotReversed = ""; }
  const gmvCents = cents(db, `SELECT COALESCE(SUM(CAST(ROUND(amount * 100) AS INTEGER)), 0) AS cents
    FROM economy_ledger WHERE type = 'MARKETPLACE_PURCHASE' AND from_user_id IS NOT NULL
      AND status = 'complete' ${groupNotReversed} ${P}`, params);
  const volume = db.prepare(`SELECT COUNT(*) AS c,
      COALESCE(SUM(CAST(ROUND(amount * 100) AS INTEGER)), 0) AS cents
    FROM economy_ledger WHERE status = 'complete' ${NR} ${P}`).get(...params);
  const creatorProceedsCents = cents(db, `SELECT COALESCE(SUM(CAST(ROUND(net * 100) AS INTEGER)), 0) AS cents
    FROM economy_ledger WHERE status = 'complete' ${groupNotReversed} ${P} AND (
      (type = 'MARKETPLACE_PURCHASE' AND from_user_id IS NULL)
      OR type = 'ROYALTY_PAYOUT')`, params);
  const refundsCents = cents(db, `SELECT COALESCE(SUM(CAST(ROUND(net * 100) AS INTEGER)), 0) AS cents
    FROM economy_ledger WHERE type = 'REFUND' AND from_user_id IS NULL AND status = 'complete' ${NR} ${P}`, params);

  // Creator liabilities: positive balances of non-system accounts.
  // These are owed to creators — never reserves, never Concord cash.
  const liabilityRows = db.prepare(`
    SELECT account, SUM(delta) AS balance_cents FROM (
      SELECT to_user_id AS account, CAST(ROUND(net * 100) AS INTEGER) AS delta
        FROM economy_ledger WHERE to_user_id IS NOT NULL AND status = 'complete' AND ${CREDIT_ROW_PREDICATE}
      UNION ALL
      SELECT from_user_id AS account, -CAST(ROUND(amount * 100) AS INTEGER) AS delta
        FROM economy_ledger WHERE from_user_id IS NOT NULL AND status = 'complete'
    ) GROUP BY account HAVING balance_cents > 0 AND account NOT LIKE '\\_\\_%' ESCAPE '\\'
  `).all();
  const creatorLiabilitiesCents = liabilityRows.reduce((s, r) => s + r.balance_cents, 0);

  const profit = distributableFeeProfit(db, {
    from, to,
    processorCostsCents: processorCostsCents ?? 0,
    concordBorneRefundsCents, concordBorneChargebacksCents, fraudReserveContributionCents,
  });
  if (!profit.ok) return profit;
  // D2/R1/S3: allocation is period-scoped like every other chain
  // figure. A period-tagged allocation (R1) attributes when its
  // allocated period is CONTAINED in the dashboard period (exact
  // period included), whenever it was recorded. A tagged allocation
  // only partially overlapping the dashboard period cannot be
  // attributed whole, so it is named in
  // allocationPartialOverlapCents/Count and not counted — never a
  // silent zero. Legacy untagged rows attribute by recorded date.
  let allocationCents = 0;
  let allocationPartialOverlapCents = 0;
  let allocationPartialOverlapCount = 0;
  try {
    const hasPeriodColumns = db.prepare("PRAGMA table_info(fee_distributions)").all()
      .some((c) => c.name === "profit_inputs_json");
    if (hasPeriodColumns) {
      const rows = db.prepare("SELECT * FROM fee_distributions").all();
      for (const a of rows) {
        const amt = Math.round(a.total_fee * 100);
        const parsed = a.profit_inputs_json ? safeParse(a.profit_inputs_json) : null;
        const tagged = Boolean(parsed) && typeof parsed === "object"
          && ("from" in parsed || "to" in parsed);
        if (!from && !to) { allocationCents += amt; continue; }
        if (!tagged) {
          if ((!from || a.created_at >= from) && (!to || a.created_at < to)) {
            allocationCents += amt;
          }
          continue;
        }
        const aFrom = a.period_from ?? null, aTo = a.period_to ?? null;
        const contained = (!from || (aFrom !== null && aFrom >= from))
          && (!to || (aTo !== null && aTo <= to));
        const overlaps = (!from || aTo === null || from < aTo)
          && (aFrom === null || !to || aFrom < to);
        if (contained) allocationCents += amt;
        else if (overlaps) {
          allocationPartialOverlapCents += amt;
          allocationPartialOverlapCount += 1;
        }
      }
    } else {
      allocationCents = Math.round((db.prepare(
        `SELECT COALESCE(SUM(total_fee), 0) AS total FROM fee_distributions WHERE 1 = 1 ${P}`)
        .get(...params)?.total || 0) * 100);
    }
  } catch {
    allocationCents = 0;
    allocationPartialOverlapCents = 0;
    allocationPartialOverlapCount = 0;
  }

  let cashCents = segregatedCashCents;
  let cashBasis = "segregated_cash_input";
  if (cashCents === null || cashCents === undefined) {
    try {
      const snap = db.prepare(
        "SELECT segregated_cash_cents FROM treasury_reserve_snapshots ORDER BY created_at DESC, rowid DESC LIMIT 1").get();
      cashCents = snap ? snap.segregated_cash_cents : null;
      cashBasis = snap ? "latest_reserve_snapshot" : "no_segregated_cash_snapshot_not_configured";
    } catch { cashCents = null; cashBasis = "no_segregated_cash_snapshot_not_configured"; }
  }

  const diffs = openReconDiffs(db);
  const diffsByKind = {};
  for (const d of diffs) diffsByKind[d.kind] = (diffsByKind[d.kind] || 0) + 1;

  return {
    ok: true,
    volume: { transactions: volume.c, amountCents: volume.cents },
    chain: {
      gmvCents,
      grossFeeRevenueCents: profit.grossFeeCents,
      processorCostsCents,
      contributionCents: processorCostsCents === null ? null : profit.grossFeeCents - processorCostsCents,
      contributionBasis: processorCostsCents === null
        ? "processor_costs_not_supplied" : "gross_fees_minus_processor_costs",
      // D2: distributable cannot be shown when processor costs are
      // unknown — honest null, never silently zero-cost.
      distributableCents: processorCostsCents === null ? null : profit.distributableCents,
      distributableBasis: processorCostsCents === null
        ? "processor_costs_not_supplied" : profit.basis,
      allocationCents,
      allocationPartialOverlapCents,
      allocationPartialOverlapCount,
      allocationBasis: "tagged allocations counted when their allocated period is contained in the dashboard period; partial overlap named in allocationPartialOverlapCents and not counted; legacy untagged by recorded date",
      cashCents,
      cashBasis,
    },
    creatorProceedsCents,
    creatorLiabilitiesCents,
    creatorLiabilitiesBasis: "positive non-system account balances; owed to creators, never reserves",
    reserves: {
      treasuryCents: Math.round(getBalance(db, TREASURY_ACCOUNT_ID).balance * 100),
      fraudReserveCents: fraudReserveBalance(db).balanceCents,
      segregatedCashCents: cashCents,
    },
    refundsCents,
    reconDiffs: { open: diffs.length, byKind: diffsByKind },
    policyVersion: POLICY_VERSION,
  };
}
