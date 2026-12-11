// economy/fees.js
// Fee schedule and calculation. All fees flow to the PLATFORM_ACCOUNT.
//
// COIN_MONEY_SPEC (founder-locked): one 2% coin fee on transfers, cash-out
// and royalties (D5, R5); a marketplace sale is the 4% marketplace fee plus
// that 2% coin fee = 6%. Token purchase keeps its old rate until the
// deposit-pricing change (R4) replaces it with the all-in Stripe gross-up.

export const COIN_FEE_RATE = 0.02;
export const MARKETPLACE_FEE_RATE = 0.04;

// Minimum cash-out (spec D8, locked): 15 coin. At 2% a payout covers the
// Connect payout cost from about 14.25 coin, so 15 clears it. Config may
// raise the floor (MIN_WITHDRAW_TOKENS) but never lower it.
export const MIN_WITHDRAW_COINS = 15;
export function minWithdrawCoins() {
  return Math.max(MIN_WITHDRAW_COINS, Number(process.env.MIN_WITHDRAW_TOKENS) || 0);
}

export const FEES = {
  TOKEN_PURCHASE: 0.0146,
  TRANSFER: COIN_FEE_RATE,
  WITHDRAWAL: COIN_FEE_RATE,
  MARKETPLACE_PURCHASE: MARKETPLACE_FEE_RATE,
  EMERGENT_TRANSFER: COIN_FEE_RATE,
  ROYALTY_PAYOUT: COIN_FEE_RATE,
  musicDistribution: 0.04,
  artDistribution: 0.04,
};

// The coin fee, applied on top of the marketplace fee for a marketplace sale.
export const UNIVERSAL_FEE_RATE = COIN_FEE_RATE;

// Fee revenue split: how collected fees are allocated
export const FEE_SPLIT = {
  TREASURY: 0.80,
  OPERATING_COSTS: 0.10,
  PAYROLL: 0.10,
};

// Platform account IDs
export const PLATFORM_ACCOUNT_ID = "__PLATFORM__";
export const TREASURY_ACCOUNT_ID = "__TREASURY__";
export const OPERATING_ACCOUNT_ID = "__OPERATING__";
export const PAYROLL_ACCOUNT_ID = "__PAYROLL__";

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
  "__RESERVES__", // legacy name of the pool account (pre Gate 5 Act 1)
  "__CONCORD__",
]);

export function isReservedDebitAccount(accountId) {
  return RESERVED_DEBIT_ACCOUNTS.has(accountId);
}

/**
 * Calculate fee for a transaction type and amount, in integer cents.
 * A marketplace purchase is the marketplace fee (4%) plus the coin fee (2%)
 * = 6%. The fee rounds to the nearest cent; net is the exact remainder.
 * @param {string} type — transaction type
 * @param {number} amount — gross amount in coin (2 decimals)
 * @returns {{ fee: number, net: number, rate: number }}
 */
export function calculateFee(type, amount) {
  const rate = FEES[type] ?? 0;
  let totalRate = rate;

  // Marketplace purchases incur both the marketplace fee AND the coin fee
  if (type === "MARKETPLACE_PURCHASE") {
    totalRate = Math.round((rate + UNIVERSAL_FEE_RATE) * 10000) / 10000;
  }

  const amountCents = Math.round(amount * 100);
  const feeCents = Math.round(amountCents * totalRate);
  return { fee: feeCents / 100, net: (amountCents - feeCents) / 100, rate: totalRate };
}
