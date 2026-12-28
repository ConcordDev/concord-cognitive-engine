// economy/transaction-engine.js
// Canonical transaction engine (Phase 2b-1, strangler over the ledger).
//
// ONE settle entry for every Concord Coin movement type:
//   marketplace · service · tip · bounty · commission · refund ·
//   royalty · withdrawal
// quoteTransaction() prices in integer cents from the policy registry;
// settleTransaction() writes exactly the quoted legs, atomically, with
// the policy version stamped, an idempotency refId required, the
// money-off gate enforced, plain P2P refused, and a conservation
// invariant (credit legs + fee + external leg == gross debit) checked
// before any row is written. Quote amounts ARE settlement amounts —
// the quote API (routes.js POST /api/economy/quote) and every rail
// price through here or through the same registry arithmetic.
//
// Strangler state (named, not silent):
//  - Routed through here: executeTransfer / executeMarketplacePurchase
//    (transfer.js adapters — tip/bounty/commission/refund/marketplace
//    callers inherit canonical settlement), creative purchaseArtifact,
//    macro purchaseWithRoyalties (non-music), auction + buy-order DTU
//    escrow (lib/auctions.js), resident earnings with a real payer
//    (lib/ai-residents.js), distributeRoyalties, processWithdrawal
//    ledger legs.
//  - Fenced with named reasons, NOT settled here:
//    · token purchase / deposit (executePurchase): deposit fee is a
//      candidate, not approved (policy-registry depositCandidate);
//      legacy 1.46% labelled, new checkouts money-gated.
//    · music external legs (settleMusic): payment targets are written
//      by the music settler against a reviewed offer; priced by the
//      same royalty quote, atomic with engine state (Audit 1 A1).
//    · fee allocation (fee-split distributeFee): allocation of
//      distributable profit, Phase 3 treasury; bounded + idempotent.
//    · emergent reserve/operating transfers, chargeback payout,
//      reversal status transition: system writers with their own
//      carve-out contracts; corrections stay compensating entries.
//    · inventory auctions: gameplay Sparks only, CC refused
//      (lib/auctions.js) — Sparks never enter this engine.
//  - Emergent seller floor: destination is the explicit named policy
//    slot ECONOMIC_POLICY.emergentSellerFloor, status pending_ruling
//    (the owner). Current behaviour (credit the emergent seller account)
//    is pinned unchanged until he rules.
//
// Money stays OFF (money-gate.js). Rollback = compensating entries;
// settled rows are never deleted or rewritten.

import { recordTransactionBatch, generateTxId, checkRefIdProcessed } from "./ledger.js";
import { PLATFORM_ACCOUNT_ID, isReservedDebitAccount } from "./fees.js";
import { assertMoneyMovementAllowed, moneyLive } from "./money-gate.js";
import {
  ECONOMIC_POLICY, POLICY_VERSION, marketplaceFeeCents, cashOutFeeCents,
  royaltyRateForGeneration,
} from "./policy-registry.js";
import { quoteRoyalties, settleRoyaltyAllocations } from "./royalty-engine.js";
import { validateBalance } from "./validators.js";

export const ESCROW_ACCOUNT_ID = "__ESCROW__";
export const CANONICAL_TYPES = Object.freeze([
  "marketplace", "service", "tip", "bounty", "commission",
  "refund", "royalty", "withdrawal",
  // Legacy FEE-labelled expense leg (pinned conservation behaviour):
  // payer -> payee at 0% additional fee, ledger type FEE.
  "fee",
]);

const dollars = (c) => c / 100;

function parseGrossCents(spec) {
  if (spec.amountCents != null) {
    // Strict integer type, no Number() coercion (true -> 1,
    // "100" -> 100), and the same $1,000,000 cap as the dollars
    // path, applied in cents (Audit 1 D9).
    const c = spec.amountCents;
    if (typeof c !== "number" || !Number.isInteger(c) || c < 0) {
      throw new Error("invalid_amount");
    }
    if (c > 100_000_000) throw new Error("amount_exceeds_maximum");
    return c;
  }
  const a = spec.amount;
  if (typeof a !== "number" || !Number.isFinite(a) || a < 0) {
    throw new Error("invalid_amount");
  }
  if (a > 1_000_000) throw new Error("amount_exceeds_maximum");
  const cents = Math.round(a * 100);
  if (Math.abs(a * 100 - cents) > 1e-6) throw new Error("invalid_amount");
  return cents;
}

function requireParty(id, error) {
  if (!id || typeof id !== "string") throw new Error(error);
  return id;
}

/**
 * Price a canonical transaction. Pure — no DB, no writes.
 * Returns integer-cent legs; settleTransaction writes exactly these
 * amounts (royalty micro-accrual/escrow may reroute a leg's TARGET
 * account at settle, never its amount).
 */
export function quoteTransaction(spec = {}) {
  const type = spec.type;
  if (type === "transfer" || type === "p2p") throw new Error("p2p_disabled");
  if (!CANONICAL_TYPES.includes(type)) throw new Error("unknown_transaction_type");
  const phase = spec.phase || null;
  const grossCents = parseGrossCents(spec);
  const free = grossCents === 0 && (type === "marketplace" || type === "service");
  if (grossCents === 0 && !free) throw new Error("invalid_amount");

  let payerId = spec.payerId || null;
  let payeeId = spec.payeeId || null;
  let feeCents = 0;
  let sellerCents = null;
  let royalty = null;
  let ledgerType;
  let gateKind = type;
  const legs = [];
  const debit = (from, to, lt, amountCents = grossCents, fee = feeCents, net = grossCents - feeCents) =>
    legs.push({ role: "debit", from, to, ledgerType: lt, amountCents, feeCents: fee, netCents: net });
  const credit = (to, lt, amountCents, role = "credit") => {
    if (amountCents > 0) legs.push({ role, from: null, to, ledgerType: lt, amountCents, feeCents: 0, netCents: amountCents });
  };
  const feeLeg = () => credit(PLATFORM_ACCOUNT_ID, "FEE", feeCents, "fee");

  if (type === "marketplace" || type === "service") {
    if (phase === "hold") {
      // Auction/buy-order escrow hold: buyer funds park in escrow, no fee.
      requireParty(payerId, "missing_payer_id");
      ledgerType = "TRANSFER";
      debit(payerId, ESCROW_ACCOUNT_ID, ledgerType, grossCents, 0, grossCents);
      credit(ESCROW_ACCOUNT_ID, ledgerType, grossCents);
      payeeId = ESCROW_ACCOUNT_ID;
    } else if (phase === "hold_refund") {
      requireParty(payeeId, "missing_payee_id");
      payerId = ESCROW_ACCOUNT_ID;
      ledgerType = "REFUND";
      gateKind = "refund";
      debit(payerId, payeeId, ledgerType, grossCents, 0, grossCents);
      credit(payeeId, ledgerType, grossCents);
    } else {
      if (phase === "release") payerId = ESCROW_ACCOUNT_ID;
      requireParty(payerId, "missing_payer_id");
      requireParty(payeeId, "missing_payee_id");
      if (payerId === payeeId) throw new Error("cannot_buy_from_self");
      feeCents = marketplaceFeeCents(grossCents);
      const netCents = grossCents - feeCents;
      royalty = (spec.royaltyRecipients?.length || spec.emergent)
        ? quoteRoyalties({
            grossCents, sellerId: payeeId, buyerId: payerId,
            emergent: !!spec.emergent, recipients: spec.royaltyRecipients || [],
          })
        : null;
      sellerCents = royalty ? royalty.sellerCents : netCents;
      ledgerType = "MARKETPLACE_PURCHASE";
      debit(payerId, payeeId, ledgerType);
      credit(payeeId, ledgerType, sellerCents);
      if (royalty) {
        for (const a of royalty.allocations) {
          legs.push({
            role: "royalty", from: null, to: a.recipientId,
            ledgerType: "ROYALTY_PAYOUT", amountCents: a.amountCents,
            feeCents: 0, netCents: a.amountCents, allocation: a,
          });
        }
      }
      feeLeg();
    }
  } else if (type === "tip") {
    requireParty(payerId, "missing_payer_id");
    requireParty(payeeId, "missing_payee_id");
    if (payerId === payeeId) throw new Error("cannot_tip_self");
    if (!spec.workRef) throw new Error("tip_requires_work_ref");
    ledgerType = "TRANSFER";
    debit(payerId, payeeId, ledgerType, grossCents, 0, grossCents);
    credit(payeeId, ledgerType, grossCents);
  } else if (type === "fee") {
    requireParty(payerId, "missing_payer_id");
    requireParty(payeeId, "missing_payee_id");
    if (payerId === payeeId) throw new Error("cannot_pay_fee_to_self");
    ledgerType = "FEE";
    debit(payerId, payeeId, ledgerType, grossCents, 0, grossCents);
    credit(payeeId, ledgerType, grossCents);
  } else if (type === "bounty") {
    if (phase === "claim") {
      requireParty(payeeId, "missing_payee_id");
      if (!spec.authorizedBy) throw new Error("bounty_claim_unauthorized");
      payerId = ESCROW_ACCOUNT_ID;
      ledgerType = "BOUNTY_CLAIM";
    } else if (phase === "refund") {
      requireParty(payeeId, "missing_payee_id");
      payerId = ESCROW_ACCOUNT_ID;
      ledgerType = "REFUND";
      gateKind = "refund";
    } else {
      requireParty(payerId, "missing_payer_id");
      payeeId = ESCROW_ACCOUNT_ID;
      ledgerType = "BOUNTY_ESCROW";
    }
    debit(payerId, payeeId, ledgerType, grossCents, 0, grossCents);
    credit(payeeId, ledgerType, grossCents);
  } else if (type === "commission") {
    if (phase === "release") {
      requireParty(payeeId, "missing_payee_id");
      payerId = ESCROW_ACCOUNT_ID;
      feeCents = marketplaceFeeCents(grossCents);
      sellerCents = grossCents - feeCents;
      ledgerType = "MARKETPLACE_PURCHASE";
      debit(payerId, payeeId, ledgerType);
      credit(payeeId, ledgerType, sellerCents);
      feeLeg();
    } else if (phase === "refund") {
      requireParty(payeeId, "missing_payee_id");
      payerId = ESCROW_ACCOUNT_ID;
      ledgerType = "REFUND";
      gateKind = "refund";
      debit(payerId, payeeId, ledgerType, grossCents, 0, grossCents);
      credit(payeeId, ledgerType, grossCents);
    } else {
      requireParty(payerId, "missing_payer_id");
      payeeId = ESCROW_ACCOUNT_ID;
      ledgerType = "TRANSFER";
      debit(payerId, payeeId, ledgerType, grossCents, 0, grossCents);
      credit(payeeId, ledgerType, grossCents);
    }
  } else if (type === "refund") {
    requireParty(payerId, "missing_payer_id");
    requireParty(payeeId, "missing_payee_id");
    if (!spec.originalRefId) throw new Error("refund_requires_original_ref");
    ledgerType = "REFUND";
    gateKind = "refund";
    debit(payerId, payeeId, ledgerType, grossCents, 0, grossCents);
    credit(payeeId, ledgerType, grossCents);
  } else if (type === "royalty") {
    requireParty(payerId, "missing_payer_id");
    const allocations = spec.allocations || [];
    if (!allocations.length) throw new Error("royalty_allocations_required");
    let sum = 0;
    for (const a of allocations) {
      if (!Number.isInteger(a.amountCents) || a.amountCents <= 0) {
        throw new Error("invalid_allocation");
      }
      sum += a.amountCents;
    }
    if (sum !== grossCents) throw new Error("allocation_sum_mismatch");
    ledgerType = "ROYALTY_PAYOUT";
    // Normalize explicit allocations to the royalty engine's shape.
    const normalized = allocations.map(a => ({
      recipientId: a.recipientId ?? null,
      contentId: a.contentId ?? null,
      generation: Number.isInteger(a.generation) ? a.generation : 0,
      weight: Number(a.weight) > 0 ? Number(a.weight) : 1,
      rate: typeof a.rate === "number" ? a.rate
        : royaltyRateForGeneration(Number.isInteger(a.generation) ? a.generation : 0),
      amountCents: a.amountCents,
      amount: dollars(a.amountCents),
      escrow: a.escrow === true || !a.recipientId ||
        String(a.recipientId).startsWith("ent_") ||
        String(a.recipientId).startsWith("__"),
    }));
    // No synthetic debit row: each allocation row debits the payer
    // (royalty-engine debitSeller topology), summing to gross.
    for (const a of normalized) {
      legs.push({
        role: "royalty", from: payerId, to: a.recipientId,
        ledgerType, amountCents: a.amountCents, feeCents: 0,
        netCents: a.amountCents, allocation: a,
      });
    }
    royalty = { poolCents: grossCents, allocations: normalized };
  } else if (type === "withdrawal") {
    requireParty(payerId, "missing_payer_id");
    if (spec.internalKind !== "earned_withdrawal") {
      throw new Error("earned_withdrawal_required");
    }
    const minCents = Math.round(ECONOMIC_POLICY.cashOut.minimum * 100);
    if (grossCents < minCents) throw new Error("below_minimum_withdrawal");
    feeCents = cashOutFeeCents(grossCents);
    ledgerType = "WITHDRAWAL";
    gateKind = "earned_withdrawal";
    debit(payerId, null, ledgerType);
    legs.push({
      role: "external", from: null, to: null, ledgerType,
      amountCents: grossCents - feeCents, feeCents: 0,
      netCents: grossCents - feeCents, external: true,
    });
    feeLeg();
  }

  const netCents = grossCents - feeCents;
  const quote = {
    ok: true,
    type, phase, ledgerType, gateKind,
    payerId, payeeId,
    grossCents, feeCents, netCents,
    gross: dollars(grossCents), fee: dollars(feeCents), net: dollars(netCents),
    sellerCents,
    seller: sellerCents == null ? null : dollars(sellerCents),
    royaltyPoolCents: royalty ? royalty.poolCents : 0,
    royaltyAllocations: royalty ? royalty.allocations : [],
    legs,
    free,
    policyVersion: POLICY_VERSION,
    moneyLive: moneyLive(),
  };
  if (spec.emergent && (type === "marketplace" || type === "service")) {
    quote.emergentSellerFloor = {
      amountCents: sellerCents,
      destination: ECONOMIC_POLICY.emergentSellerFloor.destination,
      status: ECONOMIC_POLICY.emergentSellerFloor.status,
      options: ECONOMIC_POLICY.emergentSellerFloor.options,
      decisionOwedFrom: ECONOMIC_POLICY.emergentSellerFloor.decisionOwedFrom,
      label: "pending-ruling: emergent seller floor credits the seller account (current behaviour)",
    };
  }
  // Conservation invariant, checked at quote time so a malformed spec
  // can never reach the ledger: every cent of gross is accounted by a
  // non-debit leg (credit / fee / royalty / external).
  const accounted = legs.filter(l => l.role !== "debit")
    .reduce((s, l) => s + l.amountCents, 0);
  if (accounted !== grossCents) throw new Error("conservation_violation");
  quote.conservation = { grossCents, accountedCents: accounted, ok: true };
  return quote;
}

/**
 * Settle a canonical transaction atomically. Requires spec.refId
 * (idempotency). Returns { ok, batchId, transactions, quote, amount,
 * fee, net, from, to, royaltySettlement? } or { ok:false, error }.
 */
export function settleTransaction(db, spec = {}) {
  let quote;
  try {
    quote = quoteTransaction(spec);
  } catch (err) {
    return { ok: false, error: err.message };
  }
  if (!spec.refId) return { ok: false, error: "idempotency_key_required" };
  // Money gate before idempotency/writes; refunds and earned
  // withdrawals carve out, price-0 moves nothing.
  if (!quote.free) {
    const movement = assertMoneyMovementAllowed(quote.gateKind);
    if (!movement.ok) return movement;
  }
  const existing = checkRefIdProcessed(db, spec.refId);
  if (existing.exists) {
    return { ok: true, idempotent: true, entries: existing.entries, quote };
  }
  // Royalty-only settlement writes no main legs; its rows carry the
  // royalty refId, so a duplicate event must be recognised there or
  // the replay falls into royalty_already_settled (Phase 5 pin).
  if (quote.type === "royalty" && quote.royaltyAllocations.length) {
    const royaltyRef = spec.royaltyRefId || `${spec.refId}:royalties`;
    const priorRoyalty = checkRefIdProcessed(db, royaltyRef);
    if (priorRoyalty.exists) {
      return { ok: true, idempotent: true, entries: priorRoyalty.entries, quote };
    }
  }
  if (quote.free) {
    return { ok: true, free: true, quote, amount: 0, fee: 0, net: 0, transactions: [] };
  }
  // Reserved platform accounts are never debited here; escrow is the
  // designed exception, a system refund payer is internal-only.
  if (isReservedDebitAccount(quote.payerId) && !spec.systemPayer) {
    return { ok: false, error: "reserved_account_debit" };
  }

  const batchId = generateTxId();
  const { role: callerRole, ...callerMeta } = spec.metadata || {};
  const baseMeta = {
    ...callerMeta,
    ...(callerRole ? { callerRole } : {}),
    batchId,
    canonicalType: quote.type,
    ...(quote.phase ? { phase: quote.phase } : {}),
    ...(spec.listingId ? { listingId: spec.listingId } : {}),
    ...(spec.workRef ? { workRef: spec.workRef } : {}),
    ...(spec.originalRefId ? { originalRefId: spec.originalRefId } : {}),
    ...(spec.authorizedBy ? { authorizedBy: spec.authorizedBy } : {}),
    ...(quote.emergentSellerFloor
      ? { emergentSellerFloor: {
            status: quote.emergentSellerFloor.status,
            destination: quote.emergentSellerFloor.destination } }
      : {}),
  };

  const doSettle = db.transaction(() => {
    const dupe = checkRefIdProcessed(db, spec.refId);
    if (dupe.exists) return { idempotent: true, entries: dupe.entries };
    // Balance inside the transaction: no concurrent overspend.
    // Royalty-pool debit is the one exception: it splits sale net the
    // seller was already credited by the outer sale (standalone
    // distribution may precede that credit in caller order, leaving a
    // receivable — pinned behaviour), so it balance-checks only when
    // the caller asks. Conservation still holds either way.
    if (quote.type !== "royalty" || spec.requirePayerBalance) {
      const balCheck = validateBalance(db, quote.payerId, quote.gross);
      if (!balCheck.ok) {
        throw new Error(`insufficient_balance:${balCheck.balance}:${quote.gross}`);
      }
    }

    let royaltySettlement = null;
    const entries = [];
    for (const leg of quote.legs) {
      if (leg.external || leg.role === "royalty") continue;
      entries.push({
        id: generateTxId(),
        type: leg.ledgerType,
        from: leg.from,
        to: leg.to,
        amount: dollars(leg.amountCents),
        fee: dollars(leg.feeCents),
        net: dollars(leg.netCents),
        status: "complete",
        refId: spec.refId,
        metadata: {
          ...baseMeta,
          role: leg.role,
          ...(leg.role === "fee" ? { sourceType: quote.ledgerType } : {}),
        },
        requestId: spec.requestId,
        ip: spec.ip,
      });
    }
    const results = entries.length ? recordTransactionBatch(db, entries) : [];

    if (quote.royaltyAllocations.length) {
      royaltySettlement = settleRoyaltyAllocations(db, {
        allocations: quote.royaltyAllocations,
        sellerId: quote.type === "royalty" ? quote.payerId : quote.payeeId,
        sourceTxId: spec.sourceTxId || spec.refId,
        contentId: spec.contentId || null,
        refId: spec.royaltyRefId || `${spec.refId}:royalties`,
        role: spec.royaltyRole || "royalty",
        debitSeller: quote.type === "royalty",
        requestId: spec.requestId,
        ip: spec.ip,
      });
      if (royaltySettlement.idempotent) {
        // Main legs were not a replay, so a prior royalty settle for
        // this source means inconsistent state — roll everything back.
        throw new Error("royalty_already_settled");
      }
    }
    return { results, royaltySettlement };
  });

  try {
    const out = doSettle();
    if (out.idempotent) {
      return { ok: true, idempotent: true, entries: out.entries, quote };
    }
    return {
      ok: true,
      batchId,
      transactions: out.results,
      quote,
      amount: quote.gross,
      fee: quote.fee,
      net: quote.net,
      from: quote.payerId,
      to: quote.payeeId,
      ...(out.royaltySettlement ? { royaltySettlement: out.royaltySettlement } : {}),
    };
  } catch (err) {
    if (err.message?.startsWith("insufficient_balance:")) {
      const parts = err.message.split(":");
      return {
        ok: false, error: "insufficient_balance",
        balance: Number(parts[1]), required: Number(parts[2]),
      };
    }
    if (err.message?.includes("UNIQUE constraint")) {
      return { ok: true, idempotent: true, quote };
    }
    console.error("[economy] canonical_settle_failed:", err.message);
    return { ok: false, error: err.message || "transaction_failed" };
  }
}
