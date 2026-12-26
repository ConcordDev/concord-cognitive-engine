
// CI-G15 world market screen model. Pure derivation from CI-02
// listWorldMarket output: every price shown is a listing price,
// affordability derives from a caller-supplied real Sparks balance
// (missing balance = unknown, never rendered as 0), empty market
// is an honest empty state. No CC field exists in the model.
// Panel look is SY-G02 editor work, proof-blocked-editor labelled.
// Behind cf.economy.worldMarketScreen (default OFF).
export function buildMarketScreen(market, { sparksBalance = null,
  quantity = 1 } = {}) {
  const qty = Math.max(1, Math.floor(Number(quantity)) || 1);
  const listings = Array.isArray(market?.listings) ? market.listings : [];
  const rows = listings.map((l) => {
    const total = l.priceSparks * qty;
    return { resourceId: l.resourceId, unitPriceSparks: l.priceSparks,
      quantity: qty, totalSparks: total, currency: "sparks",
      supply: l.supply ?? null,
      affordable: Number.isFinite(sparksBalance)
        ? sparksBalance >= total : null,
      affordableReason: Number.isFinite(sparksBalance) ? null
        : "balance-unknown-not-zero" };
  }).sort((a, b) => a.resourceId.localeCompare(b.resourceId));
  return { title: "World Market", currencyLabel: "Sparks",
    worldId: market?.worldId ?? null, rows,
    empty: rows.length === 0,
    emptyReason: rows.length === 0
      ? (market?.emptyReason ?? "no-listings-honest-empty") : null,
    sparksBalance: Number.isFinite(sparksBalance) ? sparksBalance : null,
    lookProof: "proof-blocked-editor (SY-G02 panel look)" };
}
export function marketScreenSummary(screen) {
  if (!screen || screen.empty)
    {return { rows: 0, cheapest: null, affordableCount: 0,
      reason: screen?.emptyReason ?? "no-screen" };}
  const priced = screen.rows.filter((r) => Number.isFinite(r.totalSparks));
  const cheapest = priced.reduce((m, r) =>
    (!m || r.totalSparks < m.totalSparks) ? r : m, null);
  return { rows: screen.rows.length,
    cheapest: cheapest ? { resourceId: cheapest.resourceId,
      totalSparks: cheapest.totalSparks } : null,
    affordableCount: screen.rows.filter((r) => r.affordable === true).length,
    unknownAffordability: screen.rows
      .filter((r) => r.affordable === null).length };
}
