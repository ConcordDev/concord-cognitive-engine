// economy/fees.js
// Fee schedule, derived from the versioned policy registry
// (economy/policy-registry.js — owner rulings 2026-12-26, doc 16 §3).
// This module restates NO ruled figure as a literal; it maps ledger
// transaction types onto registry policy.
//
// Ruled schedule:
//   - Marketplace sale: 6% flat total (one schedule, every rail).
//   - Cash-out (WITHDRAWAL): 1% capped $25; $5 minimum, 48h hold,
//     earned-only (withdrawals.js).
//   - Royalty payout: 0% — Concord's only take is the 6% marketplace fee.
//   - Emergent internal transfer: 0% — emergent pool is 100% cited humans.
//   - Typed TRANSFER circulation (tips-for-work / commission escrow):
//     0% — plain P2P is disabled outright (noP2P policy, transfer.js);
//     a commission release settles as MARKETPLACE_PURCHASE at 6% once.
//   - music/art distribution types: no production writer; priced at the
//     ruled marketplace 6% so the same act can never charge less by
//     choosing a different type label.
//
// Legacy (clearly labelled, NOT active policy): the pre-ruling 2% coin
// fee / 4%+2% split / 15-coin minimum / 80-10-10 split are retired.
// TOKEN_PURCHASE keeps the legacy 1.46% deposit rate ONLY because the
// ruled deposit figure is still a candidate (3.5% + $0.30, not approved,
// never settled at — policy-registry depositCandidate); new checkouts
// stay money-gated and the rate is replaced when the owner rules on deposit
// pricing after counsel classification.

import { ECONOMIC_POLICY, cashOutFeeCents } from "./policy-registry.js";

export const MARKETPLACE_FEE_RATE = ECONOMIC_POLICY.marketplace.rate; // 0.06 flat total
export const CASH_OUT_FEE_RATE = ECONOMIC_POLICY.cashOut.rate;        // 0.01
export const CASH_OUT_FEE_CAP = ECONOMIC_POLICY.cashOut.feeCap;       // 25

// Minimum external cash-out: $5 (ruled). Config may raise the floor
// (MIN_WITHDRAW_TOKENS) but never lower it below the ruled minimum.
// The $1 royalty micro-accrual threshold is separate (policy-registry):
// it credits creator balance and never expires; $5 gates only the
// external withdrawal.
export const MIN_WITHDRAW_COINS = ECONOMIC_POLICY.cashOut.minimum;
export function minWithdrawCoins() {
  return Math.max(MIN_WITHDRAW_COINS, Number(process.env.MIN_WITHDRAW_TOKENS) || 0);
}

// Legacy deposit rate — see header. Not a ruled parameter.
export const LEGACY_TOKEN_PURCHASE_RATE = 0.0146;

export const FEES = {
  TOKEN_PURCHASE: LEGACY_TOKEN_PURCHASE_RATE,
  TRANSFER: 0,
  WITHDRAWAL: CASH_OUT_FEE_RATE,
  MARKETPLACE_PURCHASE: MARKETPLACE_FEE_RATE,
  EMERGENT_TRANSFER: 0,
  ROYALTY_PAYOUT: ECONOMIC_POLICY.royalty.payoutFeeRate, // 0
  musicDistribution: MARKETPLACE_FEE_RATE,
  artDistribution: MARKETPLACE_FEE_RATE,
};

// Platform account IDs
export const PLATFORM_ACCOUNT_ID = "__PLATFORM__";
export const TREASURY_ACCOUNT_ID = "__TREASURY__";
export const OPERATING_ACCOUNT_ID = "__OPERATING__";
export const PAYROLL_ACCOUNT_ID = "__PAYROLL__";
// Fraud reserve (Phase 3-2): Concord-owned segregated allocation account,
// funded only from distributable fee profit contributions — never from
// creator funds, and never counted as creator liability or reserve cash
// beyond its own named balance.
export const FRAUD_RESERVE_ACCOUNT_ID = "__FRAUD_RESERVE__";

/**
 * Reserved debit accounts (Gate 5 Act 2): platform system accounts that
 * must never be debited through the user transfer path (executeTransfer).
 * Every legitimate debit of one of these accounts is a system writer going
 * through recordTransactionBatch directly — fee-split distribution,
 * chargeback payout, emergent reserve debits — so a refusal at
 * executeTransfer's door breaks no legitimate flow.
 *
 * The set is explicit, never a "__…__" prefix test: __ESCROW__ is debited
 * through executeTransfer by design (bounty claims, commission payouts)
 * and is deliberately NOT a member. The pool account is TREASURY_ACCOUNT_ID
 * ("__TREASURY__", renamed from RESERVES_ACCOUNT_ID in Gate 5 Act 1, PR
 * #1969); the legacy literal "__RESERVES__" stays listed so rows or callers
 * still using the old name remain protected. "__CONCORD__" is
 * royalty-cascade.js's CONCORD_SYSTEM_ID, pinned by test against the real
 * constant. The guard is debit-side (FROM) only: credits TO these accounts
 * (fee credits) stay allowed.
 */
export const RESERVED_DEBIT_ACCOUNTS = new Set([
  PLATFORM_ACCOUNT_ID,
  TREASURY_ACCOUNT_ID,
  OPERATING_ACCOUNT_ID,
  PAYROLL_ACCOUNT_ID,
  FRAUD_RESERVE_ACCOUNT_ID,
  "__RESERVES__", // legacy name of the pool account (pre Gate 5 Act 1)
  "__CONCORD__",
]);

export function isReservedDebitAccount(accountId) {
  return RESERVED_DEBIT_ACCOUNTS.has(accountId);
}

// Explicit fee-exempt ledger types (0% by ruling/design, never by
// fallthrough): bounty escrow/claim move held funds, refunds/reversals
// return money, FEE rows are the fee itself.
export const FEE_EXEMPT_TYPES = new Set([
  "BOUNTY_ESCROW", "BOUNTY_CLAIM", "REFUND", "REVERSAL", "FEE",
]);

/**
 * Calculate fee for a transaction type and amount, in integer cents.
 * WITHDRAWAL is 1% capped at $25 (the cap binds above $2,500); every
 * other type is its flat registry rate. Fee rounds to the nearest cent;
 * net is the exact remainder, so fee + net always equals the amount.
 * @param {string} type — transaction type
 * @param {number} amount — gross amount in coin (2 decimals)
 * @returns {{ fee: number, net: number, rate: number }}
 */
export function calculateFee(type, amount) {
  // Fail-closed (Phase 1 slice 8): an unknown type refuses — it must
  // never silently price at 0%.
  // Object.hasOwn, not `in`: prototype keys (toString, constructor,
  // __proto__) must not pass as known types and price at NaN (Audit 1 D7).
  if (!Object.hasOwn(FEES, type) && !FEE_EXEMPT_TYPES.has(type)) {
    throw new Error(`unknown_transaction_type:${type}`);
  }
  // Audit 2 E4: negative amounts refuse too — a negative fee/net pair
  // is never a price. (-0 is 0 and still prices at zero.)
  if (!(typeof amount === "number" && Number.isFinite(amount) && amount >= 0)) {
    throw new Error(`invalid_amount:${amount}`);
  }
  const rate = FEES[type] ?? 0;
  const amountCents = Math.round(amount * 100);
  const feeCents = type === "WITHDRAWAL"
    ? cashOutFeeCents(amountCents)
    : Math.round(amountCents * rate);
  return { fee: feeCents / 100, net: (amountCents - feeCents) / 100, rate };
}
