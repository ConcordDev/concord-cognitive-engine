
// CI-G16 dual wallet HUD model. Sparks are the in-world spendable
// gameplay currency; Concord Coin is display/record-only in-world
// while money is off and is NEVER spendable at an in-world surface
// (CI-01 boundary). The retired legacy concordia_credits column is
// named as what it is (currency.js: separate from the economy-
// ledger coin, never the coin itself) and is not presented as CC.
// Missing balance input = null + reason, never an invented 0.
// Behind cf.economy.dualWalletHud (default OFF).
const known = (v) => Number.isFinite(v) ? v : null;
export function deriveDualWallet({ sparks = null,
  concordCoinRecord = null, legacyCredits = null } = {}) {
  return {
    sparks: { label: "Sparks", balance: known(sparks),
      balanceReason: known(sparks) === null ? "balance-not-loaded" : null,
      spendableInWorld: true, kind: "gameplay" },
    concordCoin: { label: "Concord Coin",
      balance: known(concordCoinRecord),
      balanceReason: known(concordCoinRecord) === null
        ? "no-record-loaded-honest" : null,
      spendableInWorld: false, recordOnly: true,
      note: "record-only while money is off; never spendable in-world" },
    legacyCredits: known(legacyCredits) === null ? null
      : { label: "Legacy credits (retired column)",
          balance: legacyCredits, spendableInWorld: false,
          note: "concordia_credits is not Concord Coin (currency.js)" },
    moneyOff: true, ccMoved: 0 };
}
export function walletSpendDecision(wallet, { currency, amount } = {}) {
  if (currency === "sparks") {
    if (wallet?.sparks?.balance === null || wallet?.sparks?.balance === undefined)
      {return { ok: false, reason: "sparks-balance-unknown", ccMoved: 0 };}
    return wallet.sparks.balance >= amount
      ? { ok: true, currency: "sparks", ccMoved: 0 }
      : { ok: false, reason: "insufficient_sparks", ccMoved: 0 };
  }
  // Every non-Sparks denomination is refused in-world, always.
  return { ok: false, reason: "cc-never-spendable-in-world",
    currency: currency ?? null, ccMoved: 0, recordOnly: true };
}
