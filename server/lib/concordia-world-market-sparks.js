
// CI-02 world market -> Sparks (SB-32 executing slice, flag-gated).
// Substrate audit: world-economy.js getWorldMarket/computeMarketPrice
// price real world_market rows; getResourcePrice falls back to a
// base price for unlisted resources — this module NEVER uses that
// fallback: unlisted = refused, price comes only from a listing.
// Settlement is Sparks only via currency.js spend/awardSparks
// (CI-01: world market is gameplay). Any CC denomination
// (concord_coin / concordia_credits / cc) is refused, ccMoved 0.
// AUDIT: live routes/worlds.js /:worldId/market/trade still settles
// on legacy concordia_credits; wiring this path into the route is
// caller-side behind cf.economy.worldMarketSparks (default OFF =
// legacy behaviour byte-unchanged). Money stays off: Sparks are
// gameplay-only, no coin/fee/payout leg exists here.
import { getWorldMarket } from "./world-economy.js";
import { spendSparks, awardSparks } from "./currency.js";
import { currencyBoundaryDenial } from "./currency-map.js";
const CC_NAMES = new Set(["cc", "concord_coin", "concordia_credits",
  "concord-coin", "credits"]);
export function listWorldMarket(db, worldId) {
  const rows = getWorldMarket(db, worldId);
  return { worldId, currency: "sparks", listings: rows.map((r) => ({
      resourceId: r.resource_id, priceSparks: r.computed_price,
      supply: r.supply_count ?? null, demand: r.demand_count ?? null })),
    empty: rows.length === 0,
    emptyReason: rows.length === 0
      ? "no-world-market-rows-honest-empty" : null };
}
export function quoteWorldMarket(db, { worldId, resourceId,
  quantity = 1, currency = "sparks" } = {}) {
  if (CC_NAMES.has(String(currency).toLowerCase()))
    {return { ok: false, reason: "cc-refused-world-market-is-sparks",
      ccMoved: 0 };}
  const denial = currencyBoundaryDenial(
    { origin: "gameplay", currency, amount: 1 });
  if (denial) return { ok: false, reason: denial.code, ccMoved: 0 };
  const qty = Math.floor(Number(quantity));
  if (!Number.isFinite(qty) || qty < 1)
    {return { ok: false, reason: "invalid-quantity", ccMoved: 0 };}
  const listing = listWorldMarket(db, worldId).listings
    .find((l) => l.resourceId === resourceId);
  if (!listing)
    {return { ok: false, reason: "not-listed-here-no-fallback-price",
      resourceId, ccMoved: 0 };}
  return { ok: true, worldId, resourceId, quantity: qty,
    unitPriceSparks: listing.priceSparks,
    totalSparks: listing.priceSparks * qty, currency: "sparks",
    ccMoved: 0 };
}
function requireFlag(flagOn) {
  return flagOn ? null : { ok: false,
    reason: "cf.economy.worldMarketSparks-off-legacy-path-unchanged",
    ccMoved: 0, sparksMoved: 0 };
}
export function buyWithSparks(db, { userId, worldId, resourceId,
  quantity = 1, currency = "sparks", flagOn = false } = {}) {
  const off = requireFlag(flagOn); if (off) return off;
  const q = quoteWorldMarket(db, { worldId, resourceId, quantity, currency });
  if (!q.ok) return { ...q, sparksMoved: 0 };
  let newBalance;
  const tx = db.transaction(() => {
    newBalance = spendSparks(db, userId, q.totalSparks,
      `world_market_buy:${resourceId}`, worldId);
    const existing = db.prepare(
      "SELECT id FROM player_inventory WHERE user_id = ? AND item_id = ?")
      .get(userId, resourceId);
    if (existing)
      {db.prepare("UPDATE player_inventory SET quantity = quantity + ? WHERE id = ?")
        .run(q.quantity, existing.id);}
    else
      {db.prepare(`INSERT INTO player_inventory
        (id, user_id, item_type, item_id, item_name, quantity, quality)
        VALUES (?, ?, 'material', ?, ?, ?, 1)`)
        .run(`inv_${userId}_${resourceId}`, userId, resourceId,
          resourceId, q.quantity);}
  });
  try { tx(); } catch (e) {
    return { ok: false, reason: e.message, ccMoved: 0, sparksMoved: 0 };
  }
  return { ok: true, ...q, newSparksBalance: newBalance,
    sparksMoved: -q.totalSparks, ccMoved: 0 };
}
export function sellForSparks(db, { userId, worldId, resourceId,
  quantity = 1, currency = "sparks", flagOn = false } = {}) {
  const off = requireFlag(flagOn); if (off) return off;
  const q = quoteWorldMarket(db, { worldId, resourceId, quantity, currency });
  if (!q.ok) return { ...q, sparksMoved: 0 };
  let newBalance;
  const tx = db.transaction(() => {
    const inv = db.prepare(`SELECT COALESCE(SUM(quantity),0) AS total
      FROM player_inventory WHERE user_id = ? AND item_id = ?`)
      .get(userId, resourceId);
    if ((inv?.total ?? 0) < q.quantity)
      {throw new Error("insufficient_inventory");}
    let toConsume = q.quantity;
    const slots = db.prepare(`SELECT id, quantity FROM player_inventory
      WHERE user_id = ? AND item_id = ? ORDER BY id`).all(userId, resourceId);
    for (const slot of slots) {
      if (toConsume <= 0) break;
      if (slot.quantity <= toConsume) {
        db.prepare("DELETE FROM player_inventory WHERE id = ?").run(slot.id);
        toConsume -= slot.quantity;
      } else {
        db.prepare("UPDATE player_inventory SET quantity = quantity - ? WHERE id = ?")
          .run(toConsume, slot.id);
        toConsume = 0;
      }
    }
    newBalance = awardSparks(db, userId, q.totalSparks,
      `world_market_sell:${resourceId}`, worldId);
  });
  try { tx(); } catch (e) {
    return { ok: false, reason: e.message, ccMoved: 0, sparksMoved: 0 };
  }
  return { ok: true, ...q, newSparksBalance: newBalance,
    sparksMoved: q.totalSparks, ccMoved: 0 };
}
