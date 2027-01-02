// economy/withdrawals.js
// Multi-step withdrawal workflow: request → pending → approved → processing → complete.
// Withdrawals are NEVER instant.

import { randomUUID } from "crypto";
import { validateAmount, validateBalance } from "./validators.js";
import { calculateFee, PLATFORM_ACCOUNT_ID, minWithdrawCoins } from "./fees.js";
import { generateTxId } from "./ledger.js";
import { settleTransaction } from "./transaction-engine.js";
import { burnCoins } from "./coin-service.js";
import { isStripeSecretConfigured } from "../lib/stripe.js";
import { moneyLive } from "./money-gate.js";
import { ECONOMIC_POLICY, POLICY_VERSION } from "./policy-registry.js";
import { evaluateWithdrawalControl, riskHoldFor } from "./recon-worker.js";

function uid() {
  return "wd_" + randomUUID().replace(/-/g, "").slice(0, 16);
}

function nowISO() {
  return new Date().toISOString().replace("T", " ").replace("Z", "");
}

/**
 * Request a withdrawal. Creates a pending withdrawal record.
 * Does NOT debit balance yet — that happens at processing.
 */
// Withdrawal hold period: earnings must settle before withdrawal.
// Exported so display surfaces (wallet-clarity ledger summary) quote the
// same hold the gate enforces instead of restating the number.
export const WITHDRAWAL_HOLD_HOURS = ECONOMIC_POLICY.cashOut.holdHours; // ruled 14 days

// Concord Coin closed-loop / utility-token model.
// Only EARNED CC is withdrawable to fiat. Purchased CC (Stripe TOKEN_PURCHASE)
// is closed-loop, spend-only store credit and can NEVER be cashed back out —
// you cannot buy CC and convert it straight to USD. This one-directionality
// (deposit is closed-loop; only creator EARNINGS redeem) is the structural
// money-transmitter risk-reducer and mirrors how Roblox's Earned-Robux/DevEx
// threads the same needle. "Earned" = marketplace sales (seller credit row)
// + royalty-cascade payouts. Peer TRANSFER-in is deliberately NOT earned —
// counting it would reopen a buy-CC → transfer-to-self → cash-out launder hole.
export const WITHDRAWABLE_EARNED_TYPES = ["MARKETPLACE_PURCHASE", "ROYALTY_PAYOUT"];

/**
 * The amount of EARNED Concord Coin a user may withdraw right now.
 * Single source of truth shared by requestWithdrawal (the gate) and the
 * creator-dashboard eligibility surface (the display) so the UI never promises
 * an amount the withdrawal endpoint would reject.
 *
 *   earnedSettled = settled (>14 days) earned credits (marketplace sale seller
 *                   credit rows + royalty payouts). For marketplace we take ONLY
 *                   the seller CREDIT row (from_user_id IS NULL) so the
 *                   buyer→seller debit row (which also carries to_user_id =
 *                   seller) is not double-counted. For royalties we count ONLY
 *                   rows the system itself stamped as royalty distributions
 *                   (metadata role "creative_royalty_cascade" or "royalty" —
 *                   the two real writers). A peer transfer's credit row always
 *                   carries role "credit", so it never counts as earned no
 *                   matter what type label a row claims: fail closed on any
 *                   ROYALTY_PAYOUT row without a system royalty stamp.
 *   claimed       = everything ever withdrawn or in-flight (pending/approved/
 *                   processing/complete) — it already claims earned headroom.
 *
 * @returns {{ earnedSettled: number, claimed: number, eligible: number }}
 */
export function earnedWithdrawableBalance(db, userId, { excludeWithdrawalId = null } = {}) {
  const earnedSettledCents = db.prepare(`
    SELECT COALESCE(SUM(CAST(ROUND(net * 100) AS INTEGER)), 0) AS cents
    FROM economy_ledger
    WHERE to_user_id = ?
      AND status = 'complete'
      AND (
        created_at <= datetime('now', '-${WITHDRAWAL_HOLD_HOURS} hours')
        OR julianday(created_at) <= julianday('now', '-${WITHDRAWAL_HOLD_HOURS} hours')
      )
      AND (
        (type = 'MARKETPLACE_PURCHASE' AND from_user_id IS NULL)
        OR (type = 'ROYALTY_PAYOUT'
            AND json_extract(metadata_json, '$.role') IN ('creative_royalty_cascade', 'royalty'))
      )
  `).get(userId)?.cents || 0;

  // Refunded/reversed earnings leave the eligible pool (Phase 5 pin):
  // a canonical REFUND debit (seller bears gross) or compensating
  // REVERSAL debit (chargeback/royalty reversal) from this user nets
  // against settled earned credits. Without this, a refunded sale's
  // headroom could withdraw purchased (spend-only) coin. Conservative
  // by design: any REFUND/REVERSAL debit reduces eligibility.
  const reversedCents = db.prepare(`
    SELECT COALESCE(SUM(CAST(ROUND(amount * 100) AS INTEGER)), 0) AS cents
    FROM economy_ledger
    WHERE from_user_id = ?
      AND status = 'complete'
      AND ((type = 'REFUND' AND json_extract(metadata_json, '$.role') = 'debit')
        OR type = 'REVERSAL')
  `).get(userId)?.cents || 0;

  let claimedCents = 0;
  try {
    claimedCents = db.prepare(`
      SELECT COALESCE(SUM(CAST(ROUND(amount * 100) AS INTEGER)), 0) AS cents
      FROM economy_withdrawals
      WHERE user_id = ?
        AND status IN ('pending','approved','processing','complete')
        AND id IS NOT ?
    `).get(userId, excludeWithdrawalId)?.cents || 0;
  } catch { /* economy_withdrawals may not exist on minimal builds → 0 claimed */ }

  return {
    earnedSettled: earnedSettledCents / 100,
    reversed: reversedCents / 100,
    claimed: claimedCents / 100,
    eligible: Math.max(0, (earnedSettledCents - reversedCents - claimedCents) / 100),
  };
}

/**
 * Whether a withdrawal already on file is still covered by the owner's earned,
 * settled coin, counting every OTHER claim against it. Approval and payout
 * re-check this: a balance check alone would let bought coin out.
 */
export function earnedCoversWithdrawal(db, wd) {
  const { eligible } = earnedWithdrawableBalance(db, wd.user_id, { excludeWithdrawalId: wd.id });
  return { ok: eligible + 1e-9 >= Number(wd.amount), eligible };
}

// Daily withdrawal cap per user (defense in depth against automated drains).
const MAX_WITHDRAW_PER_DAY = Number(process.env.MAX_WITHDRAW_TOKENS_PER_DAY) || 5000;

export function requestWithdrawal(db, { userId, amount }) {
  const amountCheck = validateAmount(amount);
  if (!amountCheck.ok) return amountCheck;
  // Ruled minimum cash-out is $5, on every path (not only the route).
  const minCoins = minWithdrawCoins();
  if (amount < minCoins) {
    return { ok: false, error: "below_minimum_withdrawal", min: minCoins };
  }

  // D6: velocity + risk-hold controls are wired into the production
  // request path — a hold stops the request, velocity limits it.
  const control = evaluateWithdrawalControl(db, { userId, amountCents: Math.round(amount * 100) });
  if (!control.ok && control.error !== "velocity_limit_exceeded") return control;
  if (!control.ok) {
    // Velocity amount cap and the daily cap share the $5,000 bound:
    // when the daily cap is the binding constraint keep its existing
    // error contract (route maps it to 429); count-velocity still
    // refuses as velocity_limit_exceeded below.
    let used = 0;
    try {
      used = db.prepare(`SELECT COALESCE(SUM(amount), 0) AS total FROM economy_withdrawals
        WHERE user_id = ? AND created_at > datetime('now', '-24 hours')
          AND status IN ('pending','approved','processing','complete')`).get(userId)?.total || 0;
    } catch { /* minimal builds */ }
    if (used + amount > MAX_WITHDRAW_PER_DAY) {
      return { ok: false, error: "daily_cap_exceeded", used, cap: MAX_WITHDRAW_PER_DAY };
    }
    return control;
  }

  let usedToday = 0;
  try {
    usedToday = db.prepare(`
      SELECT COALESCE(SUM(amount), 0) AS total
      FROM economy_withdrawals
      WHERE user_id = ? AND created_at > datetime('now', '-24 hours')
        AND status IN ('pending','approved','processing','complete')
    `).get(userId)?.total || 0;
  } catch { /* economy_withdrawals may not exist on minimal builds */ }
  if (usedToday + amount > MAX_WITHDRAW_PER_DAY) {
    return { ok: false, error: "daily_cap_exceeded", used: usedToday, cap: MAX_WITHDRAW_PER_DAY };
  }

  // The 14-day hold is the anti-refund-exploit gate (sell → cash out → buyer
  // charges back). Only earned, settled CC is withdrawable — see the helper.
  const { eligible: eligibleEarned } = earnedWithdrawableBalance(db, userId);

  if (eligibleEarned < amount) {
    return {
      ok: false,
      error: "insufficient_earned_balance",
      detail: "Only earned Concord Coin (marketplace sales + royalties), settled at least 14 days, is withdrawable. Purchased coin is spend-only store credit.",
      earnedBalance: Math.round(eligibleEarned * 100) / 100,
      requestedAmount: amount,
    };
  }

  // Defense-in-depth: also require the user to actually still HOLD the coin now.
  // Earned headroom can exceed current balance if they spent earnings on-platform;
  // a withdrawal must be covered by live balance too (incl. in-flight withdrawals).
  const pendingSum = db.prepare(`
    SELECT COALESCE(SUM(amount), 0) as total
    FROM economy_withdrawals
    WHERE user_id = ? AND status IN ('pending', 'approved', 'processing')
  `).get(userId)?.total || 0;

  const balCheck = validateBalance(db, userId, amount + pendingSum);
  if (!balCheck.ok) {
    return { ok: false, error: "insufficient_balance_including_pending", pendingAmount: pendingSum, balance: balCheck.balance };
  }

  const { fee, net } = calculateFee("WITHDRAWAL", amount);
  const id = uid();
  const now = nowISO();

  db.prepare(`
    INSERT INTO economy_withdrawals (id, user_id, amount, fee, net, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)
  `).run(id, userId, amount, fee, net, now, now);

  return { ok: true, policyVersion: POLICY_VERSION, withdrawal: { id, userId, amount, fee, net, status: "pending", createdAt: now } };
}

/**
 * Approve a pending withdrawal (admin action).
 */
export function approveWithdrawal(db, { withdrawalId, reviewerId }) {
  const wd = db.prepare("SELECT * FROM economy_withdrawals WHERE id = ?").get(withdrawalId);
  if (!wd) return { ok: false, error: "withdrawal_not_found" };
  if (wd.status !== "pending") return { ok: false, error: "withdrawal_not_pending", currentStatus: wd.status };

  const now = nowISO();
  // Conditional: a concurrent reject/cancel that landed first wins.
  const claim = db.prepare(`
    UPDATE economy_withdrawals SET status = 'approved', reviewed_by = ?, reviewed_at = ?, updated_at = ?
    WHERE id = ? AND status = 'pending'
  `).run(reviewerId, now, now, withdrawalId);
  if (claim.changes !== 1) return { ok: false, error: "withdrawal_not_pending", currentStatus: db.prepare("SELECT status FROM economy_withdrawals WHERE id = ?").get(withdrawalId)?.status };

  return { ok: true, withdrawal: { ...wd, status: "approved", reviewed_by: reviewerId, reviewed_at: now } };
}

/**
 * Reject a pending withdrawal (admin action).
 */
export function rejectWithdrawal(db, { withdrawalId, reviewerId }) {
  const wd = db.prepare("SELECT * FROM economy_withdrawals WHERE id = ?").get(withdrawalId);
  if (!wd) return { ok: false, error: "withdrawal_not_found" };
  if (wd.status !== "pending") return { ok: false, error: "withdrawal_not_pending", currentStatus: wd.status };

  const now = nowISO();
  const claim = db.prepare(`
    UPDATE economy_withdrawals SET status = 'rejected', reviewed_by = ?, reviewed_at = ?, updated_at = ?
    WHERE id = ? AND status = 'pending'
  `).run(reviewerId, now, now, withdrawalId);
  if (claim.changes !== 1) return { ok: false, error: "withdrawal_not_pending", currentStatus: db.prepare("SELECT status FROM economy_withdrawals WHERE id = ?").get(withdrawalId)?.status };

  return { ok: true, withdrawal: { ...wd, status: "rejected", reviewed_by: reviewerId, reviewed_at: now } };
}

/**
 * Process an approved withdrawal — actually debits the user and records the ledger entry.
 * This is where tokens leave the system.
 */
export function processWithdrawal(db, { withdrawalId, requestId, ip }) {
  const wd = db.prepare("SELECT * FROM economy_withdrawals WHERE id = ?").get(withdrawalId);
  if (!wd) return { ok: false, error: "withdrawal_not_found" };
  if (wd.status !== "approved") return { ok: false, error: "withdrawal_not_approved", currentStatus: wd.status };

  // D6: a risk hold placed after approval stops processing.
  const hold = riskHoldFor(db, wd.user_id);
  if (hold) return { ok: false, error: "risk_hold", holdId: hold.id, reason: hold.reason };

  // A cash-out is money leaving Concord. With no payout rail (Stripe off) this
  // used to debit the creator and mark the withdrawal 'complete' with nothing
  // sent. Refuse instead; the withdrawal stays approved and the coin stays put.
  // With Stripe on, payouts go through processStripeWithdrawal.
  if (!isStripeSecretConfigured()) {
    return { ok: false, error: "payouts_not_configured", detail: "No payout rail is configured, so no money can be sent." };
  }
  // Founder money switch: manual processing debits and burns, so it is
  // gated exactly like the Connect path while money is off.
  if (!moneyLive()) {
    return { ok: false, error: "money_off", detail: "Payouts are not live yet." };
  }

  // Re-check balance at processing time
  const balCheck = validateBalance(db, wd.user_id, wd.amount);
  if (!balCheck.ok) return { ok: false, error: "insufficient_balance_at_processing", balance: balCheck.balance };
  // ...and that it is still earned, settled coin: bought coin never cashes out.
  const earned = earnedCoversWithdrawal(db, wd);
  if (!earned.ok) return { ok: false, error: "insufficient_earned_balance_at_processing", earnedBalance: earned.eligible };

  const batchId = generateTxId();
  const now = nowISO();

  const doProcess = db.transaction(() => {
    // Canonical withdrawal legs (Phase 2b-1): gross debit + 1%-cap-$25
    // fee to platform + external net, conserved and policy-stamped.
    // Earned/balance/rail checks above are the authorization; the
    // engine stamps internalKind earned_withdrawal (money-off carve-out).
    const settled = settleTransaction(db, {
      type: "withdrawal", payerId: wd.user_id, amount: wd.amount,
      refId: `withdrawal:${withdrawalId}`,
      internalKind: "earned_withdrawal",
      metadata: { withdrawalId },
      requestId, ip,
    });
    if (!settled.ok) throw new Error(`withdrawal_settle_failed:${settled.error}`);
    const results = settled.transactions;

    // Update withdrawal status — conditional claim inside the same
    // transaction, so a second processor can never also complete it.
    const claim = db.prepare(`
      UPDATE economy_withdrawals
      SET status = 'complete', ledger_id = ?, processed_at = ?, updated_at = ?
      WHERE id = ? AND status = 'approved'
    `).run(results[0].id, now, now, withdrawalId);
    if (claim.changes !== 1) throw new Error("withdrawal_not_approved");

    // The net is paid out, so it leaves the treasury in the same transaction
    // (spec P0, R9); the fee coin stays backed in the platform account.
    const burn = burnCoins(db, {
      amount: wd.net,
      userId: wd.user_id,
      refId: `withdrawal_burn:${withdrawalId}`,
      internalCarveout: "earned_withdrawal",
      requestId,
      ip,
    });
    if (!burn.ok) throw new Error(`burn_failed:${burn.error}`);

    return results;
  });

  try {
    const results = doProcess();
    return { ok: true, batchId, transactions: results, withdrawal: { ...wd, status: "complete" } };
  } catch (err) {
    if (err.message === "withdrawal_not_approved") {
      const current = db.prepare("SELECT status FROM economy_withdrawals WHERE id = ?").get(withdrawalId);
      return { ok: false, error: "withdrawal_not_approved", currentStatus: current?.status };
    }
    console.error("[economy] withdrawal_processing_failed:", err.message);
    return { ok: false, error: "withdrawal_processing_failed" };
  }
}

/**
 * Cancel a pending withdrawal (user action).
 */
export function cancelWithdrawal(db, { withdrawalId, userId }) {
  const wd = db.prepare("SELECT * FROM economy_withdrawals WHERE id = ?").get(withdrawalId);
  if (!wd) return { ok: false, error: "withdrawal_not_found" };
  if (wd.user_id !== userId) return { ok: false, error: "not_owner" };
  if (wd.status !== "pending") return { ok: false, error: "can_only_cancel_pending", currentStatus: wd.status };

  const now = nowISO();
  const claim = db.prepare(`
    UPDATE economy_withdrawals SET status = 'cancelled', updated_at = ? WHERE id = ? AND status = 'pending'
  `).run(now, withdrawalId);
  if (claim.changes !== 1) return { ok: false, error: "can_only_cancel_pending", currentStatus: db.prepare("SELECT status FROM economy_withdrawals WHERE id = ?").get(withdrawalId)?.status };

  return { ok: true, withdrawal: { ...wd, status: "cancelled" } };
}

/**
 * Get withdrawals for a user.
 */
export function getUserWithdrawals(db, userId, { limit = 25, offset = 0 } = {}) {
  const items = db.prepare(`
    SELECT * FROM economy_withdrawals WHERE user_id = ?
    ORDER BY created_at DESC LIMIT ? OFFSET ?
  `).all(userId, limit, offset);

  const total = db.prepare("SELECT COUNT(*) as c FROM economy_withdrawals WHERE user_id = ?").get(userId)?.c || 0;

  return { items, total, limit, offset };
}

/**
 * Get all withdrawals (admin view).
 */
export function getAllWithdrawals(db, { status, limit = 50, offset = 0 } = {}) {
  let sql = "SELECT * FROM economy_withdrawals WHERE 1=1";
  const params = [];

  if (status) {
    sql += " AND status = ?";
    params.push(status);
  }

  const countSql = sql.replace("SELECT *", "SELECT COUNT(*) as c");
  const total = db.prepare(countSql).get(...params)?.c || 0;

  sql += " ORDER BY created_at DESC LIMIT ? OFFSET ?";
  params.push(limit, offset);

  return { items: db.prepare(sql).all(...params), total, limit, offset };
}
