// economy/fees.js
// Fee schedule, derived from the versioned policy registry
// (economy/policy-registry.js).
// This module restates no figure as a literal; it maps ledger
// transaction types onto registry policy.
//
// Schedule:
//   - Marketplace sale: 4% flat total (one schedule, every rail).
//   - Cash-out (WITHDRAWAL): 2% capped $25; 15-coin minimum, 14-day hold,
//     earned-only (withdrawals.js).
//   - Royalty payout: the coin fee, taken when the royalty is credited.
//   - Emergent internal transfer: 0% — emergent pool is 100% cited humans.
//   - Typed TRANSFER circulation (tips-for-work / commission escrow):
//     0% — plain P2P is disabled outright (noP2P policy, transfer.js);
//     a commission release settles as MARKETPLACE_PURCHASE at 4% once.
//   - music/art distribution types: no production writer; priced at the
//     marketplace 4% so the same act can never charge less by
//     choosing a different type label.
//
// TOKEN_PURCHASE keeps the legacy rate; new checkouts are money-gated.

import { ECONOMIC_POLICY, cashOutFeeCents } from "./policy-registry.js";

export const MARKETPLACE_FEE_RATE = ECONOMIC_POLICY.marketplace.rate; // 0.04 flat total
export const CASH_OUT_FEE_RATE = ECONOMIC_POLICY.cashOut.rate;        // 0.02
export const CASH_OUT_FEE_CAP = ECONOMIC_POLICY.cashOut.feeCap;       // 25

// Minimum external cash-out: 15 coins. Config may raise the floor
// (MIN_WITHDRAW_TOKENS) but never lower it below that.
// The $1 royalty micro-accrual threshold is separate (policy-registry):
// it credits creator balance and never expires; the minimum gates only the
// external withdrawal.
export const MIN_WITHDRAW_COINS = ECONOMIC_POLICY.cashOut.minimum;
export function minWithdrawCoins() {
  return Math.max(MIN_WITHDRAW_COINS, Number(process.env.MIN_WITHDRAW_TOKENS) || 0);
}

// Legacy deposit rate — see header. Not a registry parameter.
export const LEGACY_TOKEN_PURCHASE_RATE = 0.0146;

export const FEES = {
  TOKEN_PURCHASE: LEGACY_TOKEN_PURCHASE_RATE,
  TRANSFER: 0,
  WITHDRAWAL: CASH_OUT_FEE_RATE,
  MARKETPLACE_PURCHASE: MARKETPLACE_FEE_RATE,
  EMERGENT_TRANSFER: 0,
  ROYALTY_PAYOUT: ECONOMIC_POLICY.royalty.payoutFeeRate,
  musicDistribution: MARKETPLACE_FEE_RATE,
  artDistribution: MARKETPLACE_FEE_RATE,
};

// Platform account IDs
export const PLATFORM_ACCOUNT_ID = "__PLATFORM__";
export const TREASURY_ACCOUNT_ID = "__TREASURY__";
export const OPERATING_ACCOUNT_ID = "__OPERATING__";
export const PAYROLL_ACCOUNT_ID = "__PAYROLL__";
// Fraud reserve: Concord-owned segregated allocation account,
// funded only from distributable fee profit contributions — never from
// creator funds, and never counted as creator liability or reserve cash
// beyond its own named balance.
export const FRAUD_RESERVE_ACCOUNT_ID = "__FRAUD_RESERVE__";
// Tax: the share of net profit held back for the tax bill. Nothing
// spends from it automatically.
export const TAX_ACCOUNT_ID = "__TAX__";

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
  TAX_ACCOUNT_ID,
  "__RESERVES__", // legacy name of the pool account (pre Gate 5 Act 1)
  "__CONCORD__",
]);

export function isReservedDebitAccount(accountId) {
  return RESERVED_DEBIT_ACCOUNTS.has(accountId);
}

// Explicit fee-exempt ledger types (0% by design, never by
// fallthrough): bounty escrow/claim move held funds, refunds/reversals
// return money, FEE rows are the fee itself.
export const FEE_EXEMPT_TYPES = new Set([
  "BOUNTY_ESCROW", "BOUNTY_CLAIM", "REFUND", "REVERSAL", "FEE",
]);

/**
 * Calculate fee for a transaction type and amount, in integer cents.
 * WITHDRAWAL is 2% capped at $25 (the cap binds above $1,250); every
 * other type is its flat registry rate. Fee rounds to the nearest cent;
 * net is the exact remainder, so fee + net always equals the amount.
 * @param {string} type — transaction type
 * @param {number} amount — gross amount in coin (2 decimals)
 * @returns {{ fee: number, net: number, rate: number }}
 */
export function calculateFee(type, amount) {
  // Fail-closed: an unknown type refuses — it must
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
