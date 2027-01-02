// economy/money-gate.js
// Money-off hard gate — the single config source for which money stages
// may accept or settle new value.
//
// Every settle path calls this, so a paid purchase cannot settle while
// money is off, whatever the buyer's balance.
//
// THE SWITCHES:
//   - CONCORD_MONEY_LIVE is the global kill switch.
//   - CONCORD_DEPOSITS_LIVE authorizes new coin deposits.
//   - CONCORD_MARKETPLACE_LIVE authorizes marketplace/payment-rail movement.
//   - CONCORD_CASHOUT_LIVE authorizes withdrawal processing.
//   - Every switch defaults OFF. Only the exact string "1" enables it.
//   - A stage is live only when the global switch AND that stage switch
//     are both exactly "1". Do not set them in production without approval.
//
// Price-0 (free) listings are ALWAYS allowed, money on or off: they move
// no ledger value (clone + license scopes only) and are the safe launch
// shape. Only a positive amount is gated.
//
// Fee figures live in the versioned policy registry
// (economy/policy-registry.js). FEE_RAIL_BRIEF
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

/** May new external value enter as Concord Coin? */
export function depositsLive(env = process.env) {
  return moneyLive(env) && env?.CONCORD_DEPOSITS_LIVE === "1";
}

/** May paid marketplace/payment-rail settlement occur? */
export function marketplaceLive(env = process.env) {
  return moneyLive(env) && env?.CONCORD_MARKETPLACE_LIVE === "1";
}

/** May approved withdrawals be processed into fiat? */
export function cashoutLive(env = process.env) {
  return moneyLive(env) && env?.CONCORD_CASHOUT_LIVE === "1";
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
  const live = marketplaceLive(env);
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
        "Paid purchases are not live yet. Free (price-0) listings still work.",
    };
  }
  return { ok: true, moneyLive: true, free: false };
}

/**
 * Money-movement kinds gated while money is off.
 * Carve-outs survive the kill-switch: refunds, clawbacks/reversals,
 * withdrawal of already-earned funds, and settlement of an already-paid
 * external checkout. Fiat business-lens destination charges (owner's own
 * Stripe, Concord 0% — Business OS mode 2) are not CC movement and are
 * never gated here.
 */
export const MONEY_CARVEOUT_KINDS = Object.freeze([
  "refund", "clawback", "reversal", "earned_withdrawal", "paid_checkout_settlement",
]);

const DEPOSIT_MOVEMENT_KINDS = new Set(["coin_purchase", "admin_mint", "deposit"]);
const CASHOUT_MOVEMENT_KINDS = new Set(["withdrawal", "burn", "cashout"]);

export function assertMoneyMovementAllowed(kind, env = process.env) {
  if (MONEY_CARVEOUT_KINDS.includes(kind)) return { ok: true, moneyLive: moneyLive(env), carveout: true };
  // Every non-carveout movement must belong to a staged rail. Unknown
  // kinds therefore fail with the marketplace stage rather than opening
  // merely because the global kill switch was lifted.
  let live = marketplaceLive(env);
  if (DEPOSIT_MOVEMENT_KINDS.has(kind)) live = depositsLive(env);
  else if (CASHOUT_MOVEMENT_KINDS.has(kind)) live = cashoutLive(env);
  if (!live) {
    return {
      ok: false, error: "money_off", kind,
      message: "Money movement is not live yet. " +
        "Refunds, clawbacks and withdrawal of already-earned funds still work.",
    };
  }
  return { ok: true, moneyLive: true, carveout: false };
}

/**
 * Fee/rail brief data: projection of the policy registry. DATA ONLY — nothing here is applied; pricing happens in
 * fees.js / royalty-engine.js from the same registry.
 */
export const FEE_RAIL_BRIEF = Object.freeze({
  status: "active",
  policyVersion: POLICY_VERSION,
  moneyLiveSwitch: "CONCORD_MONEY_LIVE=1 (exact string; default off)",
  stageSwitches: Object.freeze({
    deposits: "CONCORD_DEPOSITS_LIVE=1",
    marketplace: "CONCORD_MARKETPLACE_LIVE=1",
    cashout: "CONCORD_CASHOUT_LIVE=1",
  }),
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
