// economy/purchase-clawback.js
// When a card purchase of Concord Coin is refunded or charged back, the coin
// it bought must leave the buyer's wallet. Before this module, a chargeback
// was only logged and a refund issued from Stripe's dashboard had no handler,
// so the buyer kept the CC and the cash at once.
//
// Shape of a clawback, for a card purchase found by its PaymentIntent:
//   - the buyer is debited their share (the CC credited to them, pro rata to
//     the cash returned) — a REVERSAL row from the buyer;
//   - the platform is debited its 1.46% purchase-fee share the same way;
//   - the coins leave the treasury, with the cash that actually left Concord
//     (the refund, or the disputed amount plus Stripe's dispute fee).
// The buyer's balance may go below zero when they already spent the coin.
// That is deliberate: the debt stays on the books, and a negative balance
// blocks spending and withdrawals (both check the live balance).
//
// Idempotent: every row carries a refId derived from the PaymentIntent, the
// reason and the cumulative target, and the amount already clawed for that
// reason is subtracted first — a webhook re-delivery, or a second partial
// refund, only ever takes the remaining difference.

import { recordTransactionBatch, generateTxId } from "./ledger.js";
import { PLATFORM_ACCOUNT_ID } from "./fees.js";
import { burnCoins, mintCoins } from "./coin-service.js";
import { economyAudit } from "./audit.js";
import { getBalance } from "./balances.js";

const cents = (n) => Math.round(Number(n || 0) * 100);

/**
 * The card purchase of CC paid by this PaymentIntent, or null.
 * @returns {{ userId: string, netCents: number, feeCents: number, grossCents: number } | null}
 */
export function findTokenPurchase(db, paymentIntentId) {
  if (!paymentIntentId) return null;
  const credit = db.prepare(`
    SELECT to_user_id, net, ref_id FROM economy_ledger
    WHERE type = 'TOKEN_PURCHASE' AND status = 'complete' AND to_user_id IS NOT NULL
      AND json_extract(metadata_json, '$.stripePaymentIntentId') = ?
    LIMIT 1
  `).get(String(paymentIntentId));
  if (!credit) return null;
  let feeCents = 0;
  if (credit.ref_id) {
    const fee = db.prepare(`
      SELECT COALESCE(SUM(net), 0) AS total FROM economy_ledger
      WHERE type = 'FEE' AND ref_id = ? AND to_user_id = ? AND status = 'complete'
    `).get(credit.ref_id, PLATFORM_ACCOUNT_ID);
    feeCents = cents(fee?.total);
  }
  const netCents = cents(credit.net);
  return { userId: credit.to_user_id, netCents, feeCents, grossCents: netCents + feeCents };
}

function alreadyClawedCents(db, paymentIntentId, reason, party) {
  const row = db.prepare(`
    SELECT COALESCE(SUM(CASE WHEN from_user_id IS NOT NULL THEN CAST(ROUND(amount * 100) AS INTEGER)
                             ELSE -CAST(ROUND(net * 100) AS INTEGER) END), 0) AS c
    FROM economy_ledger
    WHERE type = 'REVERSAL' AND status = 'complete'
      AND json_extract(metadata_json, '$.clawbackFor') = ?
      AND json_extract(metadata_json, '$.clawbackReason') = ?
      AND (from_user_id = ? OR to_user_id = ?)
  `).get(String(paymentIntentId), reason, party, party);
  return row?.c || 0;
}

/**
 * Claw back the coin bought by a refunded or charged-back card payment.
 *
 * @param {object} db
 * @param {object} opts
 * @param {string} opts.paymentIntentId
 * @param {"refund"|"dispute"} opts.reason
 * @param {number} opts.fraction    share of the purchase returned, cumulative for this reason (0..1)
 * @param {number} opts.cashOutCents cash that left Concord for THIS step (refund delta, or dispute amount + fee)
 * @param {string} opts.sourceId     Stripe id that caused it (charge or dispute)
 * @param {string} [opts.stepKey]   unique key for this cash movement (cumulative refund total, or the dispute id)
 * @returns {{ ok: boolean, action: string, userId?: string, clawedCents?: number, balanceAfter?: number }}
 */
export function clawBackTokenPurchase(db, { paymentIntentId, reason, fraction, cashOutCents, sourceId, stepKey, requestId, ip }) {
  const purchase = findTokenPurchase(db, paymentIntentId);
  if (!purchase) return { ok: true, action: "not_a_token_purchase" };

  const f = Math.max(0, Math.min(1, Number(fraction) || 0));
  const targetBuyer = Math.round(purchase.netCents * f);
  const targetFee = Math.round(purchase.feeCents * f);
  const buyerDelta = targetBuyer - alreadyClawedCents(db, paymentIntentId, reason, purchase.userId);
  const feeDelta = targetFee - alreadyClawedCents(db, paymentIntentId, reason, PLATFORM_ACCOUNT_ID);
  // Card costs: cash that left Concord beyond the coin coming back — the card
  // fee the buyer had paid on top (Stripe keeps it when the charge is
  // refunded or disputed) and Stripe's dispute fee. Concord does not carry
  // card costs, so the buyer who caused them owes them, as a debit like the
  // coin itself. Keyed by the cash movement, so a re-delivery is a no-op.
  const cash = Math.max(0, Math.round(Number(cashOutCents) || 0));
  const costsCents = Math.max(0, cash - Math.max(0, buyerDelta) - Math.max(0, feeDelta));
  const costsRef = costsCents > 0 && stepKey !== undefined && stepKey !== null
    ? `clawback_costs:${paymentIntentId}:${reason}:${stepKey}` : null;
  const costsSeen = costsRef ? !!db.prepare("SELECT 1 FROM economy_ledger WHERE ref_id = ? LIMIT 1").get(costsRef) : true;
  if (buyerDelta <= 0 && feeDelta <= 0 && costsSeen) return { ok: true, action: "already_clawed_back", userId: purchase.userId };

  const tag = `${paymentIntentId}:${reason}:${targetBuyer + targetFee}`;
  const base = { clawbackFor: String(paymentIntentId), clawbackReason: reason, sourceId: sourceId || null };
  const entries = [];
  if (buyerDelta > 0) {
    entries.push({
      id: generateTxId(), type: "REVERSAL", from: purchase.userId, to: null,
      amount: buyerDelta / 100, fee: 0, net: buyerDelta / 100, status: "complete",
      refId: `clawback:${tag}:buyer`, metadata: { ...base, role: "debit", clawbackRole: "buyer" }, requestId, ip,
    });
  }
  if (feeDelta > 0) {
    entries.push({
      id: generateTxId(), type: "REVERSAL", from: PLATFORM_ACCOUNT_ID, to: null,
      amount: feeDelta / 100, fee: 0, net: feeDelta / 100, status: "complete",
      refId: `clawback:${tag}:fee`, metadata: { ...base, role: "debit", clawbackRole: "platform_fee" }, requestId, ip,
    });
  }
  if (!costsSeen) {
    // Its own clawbackReason, so the cumulative coin targets above never
    // count it.
    entries.push({
      id: generateTxId(), type: "REVERSAL", from: purchase.userId, to: null,
      amount: costsCents / 100, fee: 0, net: costsCents / 100, status: "complete",
      refId: costsRef,
      metadata: { ...base, clawbackReason: `${reason}_card_costs`, role: "debit", clawbackRole: "card_costs" },
      requestId, ip,
    });
  }

  try {
    db.transaction(() => recordTransactionBatch(db, entries))();
  } catch (err) {
    if (/UNIQUE constraint/.test(String(err?.message))) return { ok: true, action: "already_clawed_back", userId: purchase.userId };
    throw err;
  }

  const coins = Math.max(0, buyerDelta) + Math.max(0, feeDelta) + (costsSeen ? 0 : costsCents);
  const burn = burnCoins(db, {
    amount: coins / 100,
    usdAmount: cash / 100,
    userId: purchase.userId,
    refId: `clawback_burn:${tag}`,
    requestId, ip,
  });

  const { balance } = getBalance(db, purchase.userId);
  economyAudit(db, {
    action: reason === "dispute" ? "chargeback_clawback" : "refund_clawback",
    userId: purchase.userId,
    amount: coins / 100,
    details: {
      paymentIntentId, sourceId, fraction: f, buyerClawedCents: Math.max(0, buyerDelta),
      feeClawedCents: Math.max(0, feeDelta), cardCostsCents: costsSeen ? 0 : costsCents,
      cashOutCents, balanceAfter: balance,
      treasuryBurn: burn.ok ? "ok" : burn.error,
    },
    requestId, ip,
  });
  if (balance < 0) {
    // The buyer spent coin they no longer paid for. Recorded for review;
    // the negative balance itself blocks further spending and withdrawals.
    economyAudit(db, {
      action: "chargeback_debt",
      userId: purchase.userId,
      amount: -balance,
      details: { paymentIntentId, reason, sourceId },
      requestId, ip,
    });
  }
  return { ok: true, action: "clawed_back", userId: purchase.userId, clawedCents: coins, balanceAfter: balance };
}

/**
 * A dispute the platform WON: Stripe returns the funds, so the coin clawed
 * back for that dispute goes back to the buyer (and the fee share to the
 * platform), and the coins are re-minted against the returned cash.
 */
export function restoreDisputedPurchase(db, { paymentIntentId, disputeId, cashInCents, unreturnedCostCents = 0, requestId, ip }) {
  const purchase = findTokenPurchase(db, paymentIntentId);
  if (!purchase) return { ok: true, action: "not_a_token_purchase" };
  // Credit rows carry no from_user_id, so the debit-side unique ref index does
  // not cover them: check the refId first to stay idempotent.
  const seen = db.prepare("SELECT 1 FROM economy_ledger WHERE ref_id = ? LIMIT 1").get(`dispute_won:${disputeId}:buyer`)
    || db.prepare("SELECT 1 FROM economy_ledger WHERE ref_id = ? LIMIT 1").get(`dispute_won:${disputeId}:fee`)
    || db.prepare("SELECT 1 FROM economy_ledger WHERE ref_id = ? LIMIT 1").get(`dispute_won:${disputeId}:costs`);
  if (seen) return { ok: true, action: "already_restored" };
  const buyer = alreadyClawedCents(db, paymentIntentId, "dispute", purchase.userId);
  const fee = alreadyClawedCents(db, paymentIntentId, "dispute", PLATFORM_ACCOUNT_ID);
  // Card costs charged to the buyer for this dispute come back too, less
  // whatever Stripe kept even though the dispute was won.
  const costsCharged = alreadyClawedCents(db, paymentIntentId, "dispute_card_costs", purchase.userId);
  const costs = Math.max(0, costsCharged - Math.max(0, Math.round(Number(unreturnedCostCents) || 0)));
  if (buyer <= 0 && fee <= 0 && costs <= 0) return { ok: true, action: "nothing_to_restore" };

  const base = { clawbackFor: String(paymentIntentId), clawbackReason: "dispute", sourceId: disputeId, role: "dispute_won" };
  const entries = [];
  if (buyer > 0) {
    entries.push({
      id: generateTxId(), type: "REVERSAL", from: null, to: purchase.userId,
      amount: buyer / 100, fee: 0, net: buyer / 100, status: "complete",
      refId: `dispute_won:${disputeId}:buyer`, metadata: base, requestId, ip,
    });
  }
  if (costs > 0) {
    entries.push({
      id: generateTxId(), type: "REVERSAL", from: null, to: purchase.userId,
      amount: costs / 100, fee: 0, net: costs / 100, status: "complete",
      refId: `dispute_won:${disputeId}:costs`,
      metadata: { ...base, clawbackReason: "dispute_card_costs" }, requestId, ip,
    });
  }
  if (fee > 0) {
    entries.push({
      id: generateTxId(), type: "REVERSAL", from: null, to: PLATFORM_ACCOUNT_ID,
      amount: fee / 100, fee: 0, net: fee / 100, status: "complete",
      refId: `dispute_won:${disputeId}:fee`, metadata: base, requestId, ip,
    });
  }
  db.transaction(() => recordTransactionBatch(db, entries))();

  const coins = buyer + fee + costs;
  mintCoins(db, {
    amount: coins / 100,
    usdAmount: Math.max(0, Math.round(Number(cashInCents) || 0)) / 100,
    userId: purchase.userId,
    refId: `dispute_won_mint:${disputeId}`,
    requestId, ip,
  });
  economyAudit(db, {
    action: "chargeback_won_restored",
    userId: purchase.userId,
    amount: coins / 100,
    details: { paymentIntentId, disputeId, cashInCents, cardCostsRestoredCents: costs, unreturnedCostCents },
    requestId, ip,
  });
  return { ok: true, action: "restored", userId: purchase.userId, restoredCents: coins };
}
