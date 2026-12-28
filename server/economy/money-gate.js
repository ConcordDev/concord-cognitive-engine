// economy/money-gate.js
// Money-off hard gate — the single config source for whether paid
// purchases may settle.
//
// Founder ruling (standing): money stays OFF until the lens walk is done
// and every surface is usable and trustworthy; money switches on only by
// the owner's explicit ruling. Before this module, "money off" was config
// (Stripe unconfigured, earned-only cash-out), NOT a purchase-path gate:
// a paid purchase settled whenever the buyer had a balance. This gate
// closes that hole at the settle paths themselves.
//
// THE SWITCH: CONCORD_MONEY_LIVE
//   - Default OFF. Unset, empty, "0", "true", "yes" — all OFF.
//   - The ONLY value that turns money on is the exact string "1":
//         CONCORD_MONEY_LIVE=1
//   - Do not set it in production without the owner's money-on ruling.
//   - Tests whose subject is settlement math may set it in test setup.
//
// Price-0 (free) listings are ALWAYS allowed, money on or off: they move
// no ledger value (clone + license scopes only) and are the safe launch
// shape. Only a positive amount is gated.
//
// Fee figures live in the versioned policy registry
// (economy/policy-registry.js, owner rulings 2026-12-26). FEE_RAIL_BRIEF
// below is a read-only projection of that registry for status surfaces;
// it prices nothing itself.

import { FEES, MIN_WITHDRAW_COINS } from "./fees.js";
import { ECONOMIC_POLICY, POLICY_VERSION } from "./policy-registry.js";

/**
 * Is money live? Default OFF; only CONCORD_MONEY_LIVE === "1" (exact
 * string) turns it on.
 * @param {object} [env] — defaults to process.env; injectable for tests.
 * @returns {boolean}
 */
export function moneyLive(env = process.env) {
  return env?.CONCORD_MONEY_LIVE === "1";
}

/** A storable price: numeric, finite, >= 0 (Audit 1 D1). */
export function isValidPrice(amount) {
  return typeof amount === "number" && Number.isFinite(amount) && amount >= 0;
}

/**
 * Gate a purchase settlement by amount.
 *   - amount === 0 (price-0 / free): always allowed.
 *   - amount > 0 while money is off: refused { ok:false, error:"money_off" }
 *     — callers must return this BEFORE writing any ledger/purchase rows.
 *   - amount > 0 while money is on: allowed.
 *   - anything else (string, negative, NaN, Infinity, null, object):
 *     refused { ok:false, error:"invalid_price" }, money on or off.
 *     Fail-closed (Audit 1 D1): a stored string price "100" previously
 *     passed as "free" and settled while money was off, and a negative
 *     price took free-clone paths. Only exact numeric 0 is free.
 * @param {number} amount — purchase price in Concord Coin.
 * @param {object} [env] — defaults to process.env; injectable for tests.
 * @returns {{ ok: true, moneyLive: boolean, free: boolean }
 *          | { ok: false, error: string, amount: *, message: string }}
 */
export function assertPaidPurchaseAllowed(amount, env = process.env) {
  const live = moneyLive(env);
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0) {
    return {
      ok: false,
      error: "invalid_price",
      amount,
      message: "Price must be a finite number >= 0; price-0 is the only free case.",
    };
  }
  if (amount === 0) {
    return { ok: true, moneyLive: live, free: true };
  }
  if (!live) {
    return {
      ok: false,
      error: "money_off",
      amount,
      message:
        "Paid purchases are not live yet. Free (price-0) listings still work; " +
        "money switches on only by founder ruling (CONCORD_MONEY_LIVE=1).",
    };
  }
  return { ok: true, moneyLive: true, free: false };
}

/**
 * Money-movement kinds gated while money is off (Phase 1 slice 5).
 * Carve-outs survive the kill-switch: refunds, clawbacks/reversals,
 * withdrawal of already-earned funds, and settlement of an already-paid
 * external checkout. Fiat business-lens destination charges (owner's own
 * Stripe, Concord 0% — Business OS mode 2) are not CC movement and are
 * never gated here.
 */
export const MONEY_CARVEOUT_KINDS = Object.freeze([
  "refund", "clawback", "reversal", "earned_withdrawal", "paid_checkout_settlement",
]);

export function assertMoneyMovementAllowed(kind, env = process.env) {
  if (MONEY_CARVEOUT_KINDS.includes(kind)) return { ok: true, moneyLive: moneyLive(env), carveout: true };
  if (!moneyLive(env)) {
    return {
      ok: false, error: "money_off", kind,
      message: "Money movement is not live yet (CONCORD_MONEY_LIVE=1 by founder ruling only). " +
        "Refunds, clawbacks and withdrawal of already-earned funds still work.",
    };
  }
  return { ok: true, moneyLive: true, carveout: false };
}

/**
 * Fee/rail brief data: projection of the ruled policy registry
 * (2026-12-26). DATA ONLY — nothing here is applied; pricing happens in
 * fees.js / royalty-engine.js from the same registry. The pre-ruling
 * divergent-rail brief (5% macro rail, 2% coin fee, 80/10/10) is retired:
 * Phase 2a unified every rail at the ruled 6%.
 */
export const FEE_RAIL_BRIEF = Object.freeze({
  status: "ruled_2026-12-26",
  policyVersion: POLICY_VERSION,
  moneyLiveSwitch: "CONCORD_MONEY_LIVE=1 (exact string; default off)",
  marketplaceRate: ECONOMIC_POLICY.marketplace.rate,
  cashOut: ECONOMIC_POLICY.cashOut,
  royalty: ECONOMIC_POLICY.royalty,
  allocation: ECONOMIC_POLICY.allocation,
  depositCandidate: ECONOMIC_POLICY.depositCandidate,
  noP2P: ECONOMIC_POLICY.noP2P,
  routing: ECONOMIC_POLICY.routing,
  feeSchedule: FEES,
  minWithdrawCoins: MIN_WITHDRAW_COINS,
  withdrawalHoldHours: ECONOMIC_POLICY.cashOut.holdHours,
});
