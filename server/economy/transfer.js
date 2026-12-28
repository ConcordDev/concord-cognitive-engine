// economy/transfer.js
// Legacy transfer entry points, now ADAPTERS over the canonical
// transaction engine (economy/transaction-engine.js, Phase 2b-1).
// executeTransfer / executeMarketplacePurchase translate their
// historical type labels into canonical specs and settle through the
// single engine entry — same return shapes, same error names, same
// ledger row topology (debit half + credit half + fee row), plus
// canonicalType/policyVersion stamps. Fenced non-canonical writers
// below: executePurchase (deposit candidate not approved) and
// executeReversal (status-transition correction; compensating-entry
// refunds go through canonical type "refund").

import { recordTransactionBatch, generateTxId, checkRefIdProcessed, appendLedgerStatus, effectiveLedgerStatus, compensatingEntriesFor, isCompensatingReversalLeg } from "./ledger.js";
import { calculateFee, FEES, FEE_EXEMPT_TYPES, PLATFORM_ACCOUNT_ID, isReservedDebitAccount } from "./fees.js";
import { validateAmount, validateUsers } from "./validators.js";
import { assertPaidPurchaseAllowed, assertMoneyMovementAllowed } from "./money-gate.js";
import { settleTransaction, ESCROW_ACCOUNT_ID } from "./transaction-engine.js";

/**
 * Classify a transfer for the money-off gate / no-P2P policy.
 * Typed circulation (tips-for-work, bounty escrow/claim, commission
 * escrow, marketplace settlement) is distinguishable from plain
 * peer-to-peer TRANSFER; refunds are carve-outs.
 */
// Audit 1 D11: classification NEVER trusts caller-asserted metadata
// (subtype/role). Typed TRANSFER circulation is declared by the internal
// caller via the explicit `internalKind` option, which user routes do
// not pass and cannot set from a request body. Metadata subtype/role
// remain audit labels on the written rows only.
const INTERNAL_TRANSFER_KINDS = new Set(["tip", "commission", "refund"]);
export function classifyTransfer(type, internalKind) {
  if (type === "REFUND" || type === "REVERSAL") return "refund";
  if (type === "BOUNTY_ESCROW" || type === "BOUNTY_CLAIM") return "bounty";
  if (type === "MARKETPLACE_PURCHASE") return "purchase";
  if (type === "TRANSFER") {
    return INTERNAL_TRANSFER_KINDS.has(internalKind) ? internalKind : "p2p_transfer";
  }
  return "other_transfer";
}

// Audit 2 E1: the ONLY types executeTransfer may write. Its split
// debit+credit shape is safe exactly for these — CREDIT_ROW_PREDICATE
// (balances.js) excludes their debit half, so the recipient credits
// once. Every other known fee type (ROYALTY_PAYOUT, EMERGENT_TRANSFER,
// WITHDRAWAL, TOKEN_PURCHASE, musicDistribution, artDistribution) is
// written by its own system writer as a genuine single both-sided row
// (or a mint/burn pair); riding this split shape double-credited the
// recipient and minted CC money-on. Those writers do not come through
// here, and no production caller passes those types here. The
// predicate deliberately does NOT generalize to all role='debit' rows:
// emergent-accounts transferToReserve's single EMERGENT_TRANSFER row
// carries role debit and its credit must count. Allowlisting here is
// the correct layer. Pinned by audit2-e1-transfer-type-allowlist.
export const EXECUTE_TRANSFER_TYPES = new Set([
  "TRANSFER", "MARKETPLACE_PURCHASE", "BOUNTY_ESCROW", "BOUNTY_CLAIM",
  "REFUND", "REVERSAL", "FEE",
]);

export function executeTransfer(db, { from, to, amount, type = "TRANSFER", metadata = {}, refId, requestId, ip, internalKind }) {
  const kind = classifyTransfer(type, internalKind);
  // No-P2P (slice 9, 2026-12-26 ruling): plain peer-to-peer TRANSFER is
  // disabled in the policy layer, money on or off.
  if (kind === "p2p_transfer") return { ok: false, error: "p2p_disabled" };
  // Money-off gate (slice 5) before allowlist/idempotency, so money-off
  // refusals stay money_off. Refunds carve out.
  const movement = assertMoneyMovementAllowed(kind);
  if (!movement.ok) return movement;
  if (!EXECUTE_TRANSFER_TYPES.has(type)) {
    const known = Object.hasOwn(FEES, type) || FEE_EXEMPT_TYPES.has(type);
    return { ok: false, error: known ? "unsupported_transfer_type" : "unknown_transaction_type" };
  }
  if (refId) {
    const existing = checkRefIdProcessed(db, refId);
    if (existing.exists) return { ok: true, idempotent: true, entries: existing.entries };
  }
  const amountCheck = validateAmount(amount);
  if (!amountCheck.ok) return amountCheck;
  const userCheck = validateUsers(from, to);
  if (!userCheck.ok) return userCheck;
  // Reserved-account guard (Gate 5 Act 2): platform system accounts are
  // never debited through this path; __ESCROW__ releases ride it by design.
  if (isReservedDebitAccount(from)) return { ok: false, error: "reserved_account_debit" };

  // Translate the legacy label into a canonical spec (Phase 2b-1).
  // Authorization for bounty claim / refund linkage was established by
  // the internal caller (poster-as-actor, dispute record); the engine
  // stamps it. Direct engine callers must name their own authorizer.
  const settleRefId = refId || `transfer:${generateTxId()}`;
  let spec;
  if (type === "TRANSFER" && internalKind === "tip") {
    spec = { type: "tip", payerId: from, payeeId: to, amount,
      workRef: metadata.workRef || metadata.contentId || settleRefId };
  } else if (type === "TRANSFER" && internalKind === "commission") {
    spec = to === ESCROW_ACCOUNT_ID
      ? { type: "commission", phase: "hold", payerId: from, amount }
      : { type: "commission", phase: "release", payeeId: to, amount };
  } else if (type === "TRANSFER" && internalKind === "refund") {
    spec = from === ESCROW_ACCOUNT_ID
      ? { type: "commission", phase: "refund", payeeId: to, amount }
      : { type: "refund", payerId: from, payeeId: to, amount,
          originalRefId: metadata.originalRefId || metadata.originalTxId || settleRefId };
  } else if (type === "BOUNTY_ESCROW") {
    spec = { type: "bounty", phase: "escrow", payerId: from, amount };
  } else if (type === "BOUNTY_CLAIM") {
    spec = { type: "bounty", phase: "claim", payeeId: to, amount,
      authorizedBy: metadata.authorizedBy || "internal_caller" };
  } else if (type === "MARKETPLACE_PURCHASE") {
    spec = from === ESCROW_ACCOUNT_ID
      ? { type: "commission", phase: "release", payeeId: to, amount }
      : { type: "marketplace", payerId: from, payeeId: to, amount };
  } else if (type === "REFUND" || type === "REVERSAL") {
    spec = { type: "refund", payerId: from, payeeId: to, amount,
      originalRefId: metadata.originalRefId || metadata.originalTxId || settleRefId };
  } else if (type === "FEE") {
    spec = { type: "fee", payerId: from, payeeId: to, amount };
  } else {
    return { ok: false, error: "unsupported_transfer_type" };
  }
  const result = settleTransaction(db, {
    ...spec, refId: settleRefId, metadata, requestId, ip,
  });
  if (!result.ok) {
    if (result.error === "cannot_buy_from_self") {
      return { ok: false, error: "cannot_transfer_to_self" };
    }
    return result;
  }
  return { ...result, from, to };
}

/**
 * Execute a marketplace purchase: buyer pays seller, platform takes
 * the ruled 6%. Canonical engine settlement (Phase 2b-1); price-0
 * never reaches here (free listings settle ledger-free upstream).
 */
export function executeMarketplacePurchase(db, { buyerId, sellerId, amount, listingId, metadata = {}, refId, requestId, ip }) {
  if (refId) {
    const existing = checkRefIdProcessed(db, refId);
    if (existing.exists) return { ok: true, idempotent: true, entries: existing.entries };
  }
  const moneyGate = assertPaidPurchaseAllowed(amount);
  if (!moneyGate.ok) return moneyGate;
  const amtCheck = validateAmount(amount);
  if (!amtCheck.ok) return amtCheck;
  if (!buyerId) return { ok: false, error: "missing_buyer_id" };
  if (!sellerId) return { ok: false, error: "missing_seller_id" };
  // A sale's seller credit counts as EARNED, withdrawable CC; a buyer
  // paying themselves would launder purchased CC into cash-out-able
  // earnings, so no marketplace path may settle a self-sale.
  if (String(buyerId) === String(sellerId)) return { ok: false, error: "cannot_buy_from_self" };
  const result = settleTransaction(db, {
    type: "marketplace", payerId: buyerId, payeeId: sellerId, amount,
    refId: refId || `marketplace:${generateTxId()}`,
    listingId, metadata, requestId, ip,
  });
  if (!result.ok) return result;
  return { ...result, buyerId, sellerId, listingId };
}

/**
 * FENCED (named reason, Phase 2b-1): token purchase / deposit is not
 * a canonical type — the deposit fee is a candidate, not approved
 * (policy-registry depositCandidate, never settled at). Legacy
 * legacy 1.46% labelled in fees.js; new checkouts money-gated,
 * settlement carve-out only.
 * Execute a token purchase (external money → tokens).
 * No sender — tokens are minted to the buyer, with a fee to platform.
 */
export function executePurchase(db, { userId, amount, metadata = {}, refId, requestId, ip, internalCarveout }) {
  // Coin buying / admin mint gate (slice 5). Carve-out: settlement of an
  // already-paid, signature-verified Stripe checkout — refusing it would
  // strand a buyer who already paid; new checkouts are gated at creation
  // instead. Audit 1 D11: the carve-out is the explicit internal-only
  // option set by the signature-verified webhook handler, never
  // caller-asserted stripe metadata.
  const movement = assertMoneyMovementAllowed(
    internalCarveout === "paid_checkout_settlement" ? "paid_checkout_settlement" : "coin_purchase");
  if (!movement.ok) return movement;
  // Idempotency: if refId provided, check if already processed
  if (refId) {
    const existing = checkRefIdProcessed(db, refId);
    if (existing.exists) return { ok: true, idempotent: true, entries: existing.entries };
  }

  const amountCheck = validateAmount(amount);
  if (!amountCheck.ok) return amountCheck;

  if (!userId) return { ok: false, error: "missing_user_id" };

  const { fee, net } = calculateFee("TOKEN_PURCHASE", amount);
  const batchId = generateTxId();

  const entries = [
    // Credit: buyer gets net tokens
    {
      id: generateTxId(),
      type: "TOKEN_PURCHASE",
      from: null,
      to: userId,
      amount: net,
      fee: 0,
      net,
      status: "complete",
      refId,
      metadata: { ...metadata, batchId, role: "credit", grossAmount: amount },
      requestId,
      ip,
    },
  ];

  // Fee to platform
  if (fee > 0) {
    entries.push({
      id: generateTxId(),
      type: "FEE",
      from: null,
      to: PLATFORM_ACCOUNT_ID,
      amount: fee,
      fee: 0,
      net: fee,
      status: "complete",
      refId,
      metadata: { ...metadata, batchId, role: "fee", sourceType: "TOKEN_PURCHASE" },
      requestId,
      ip,
    });
  }

  const doPurchase = db.transaction(() => {
    if (refId) {
      const dupe = checkRefIdProcessed(db, refId);
      if (dupe.exists) return { idempotent: true, entries: dupe.entries };
    }
    return recordTransactionBatch(db, entries);
  });

  try {
    const results = doPurchase();
    if (results.idempotent) return { ok: true, idempotent: true, entries: results.entries };
    return { ok: true, batchId, transactions: results, amount, fee, net };
  } catch (err) {
    if (err.message?.includes('UNIQUE constraint') && refId) {
      return { ok: true, idempotent: true };
    }
    console.error("[economy] purchase_failed:", err.message);
    return { ok: false, error: "purchase_failed" };
  }
}

/**
 * Reversal of an arbitrary row (Phase 3-1 append-only fix): the
 * original row is NEVER updated in place. Money effect is the
 * compensating REVERSAL entry alone (original + compensating net to
 * zero in every balance reader); the status transition is recorded
 * in economy_ledger_status_history. The old UPDATE-in-place both
 * rewrote history AND double-counted (original excluded + reversal
 * counted left the recipient at −amount).
 */
export function executeReversal(db, { originalTxId, reason, requestId, ip }) {
  const original = db.prepare("SELECT * FROM economy_ledger WHERE id = ?").get(originalTxId);
  if (!original) return { ok: false, error: "transaction_not_found" };
  // D8: a compensating REVERSAL leg is not itself reversible —
  // reversing it would un-net one leg while the original stays
  // reversed. Un-reversing is a new correction, not this path.
  if (isCompensatingReversalLeg(original)) {
    return { ok: false, error: "compensating_leg_not_reversible", originalTxId };
  }
  if (original.status === "reversed" || effectiveLedgerStatus(db, originalTxId) === "reversed") {
    return { ok: false, error: "already_reversed" };
  }
  if (original.status !== "complete") return { ok: false, error: "transaction_not_complete", status: original.status };

  const batchId = generateTxId();

  const doReversal = db.transaction(() => {
    const entries = compensatingEntriesFor([original], {
      refId: `reversal:${originalTxId}`,
      metadata: { reason, batchId }, requestId, ip,
    });
    const results = recordTransactionBatch(db, entries);
    appendLedgerStatus(db, {
      ledgerId: originalTxId, toStatus: "reversed", reason,
      compensatingTxId: entries[0]?.id || null, refId: `reversal:${originalTxId}`,
    });
    return results;
  });

  try {
    const results = doReversal();
    return { ok: true, batchId, transactions: results, originalTxId };
  } catch (err) {
    console.error("[economy] reversal_failed:", err.message);
    return { ok: false, error: "reversal_failed" };
  }
}
