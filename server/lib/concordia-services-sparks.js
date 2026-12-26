
// CI-15 services/repair/rewards -> Sparks. Repair cost is the real
// gear-durability repairCostFor derivation, never a price invented
// here. Rewards classify through CI-01 currencyForProvenance:
// gameplay/quest_reward settle in Sparks; user_dtu_sale and
// creator_storefront are Concord Coin territory and are REFUSED in
// this module (record-only while money is off, CI-04 storefront);
// unknown provenance is refused, never guessed. This module writes
// no concordia_credits anywhere (pinned by source scan) and moves
// Sparks only through currency.js helpers behind the flag.
import { repairCostFor } from "./gear-durability.js";
import { spendSparks, awardSparks } from "./currency.js";
import { currencyForProvenance } from "./currency-map.js";
export function repairQuote(item) {
  const cost = repairCostFor(item);
  return { costSparks: cost, currency: "sparks", ccMoved: 0,
    needsRepair: cost > 0,
    reason: cost > 0 ? null
      : "no-durability-loss-or-no-durability-data-honest" };
}
export function repairWithSparks(db, { userId, item, flagOn = false,
  currency = "sparks" } = {}) {
  if (!flagOn) {return { ok: false, reason: "cf.economy.servicesSparks-off",
    sparksMoved: 0, ccMoved: 0 };}
  if (currency !== "sparks")
    {return { ok: false, reason: "cc-refused-repair-is-sparks",
      sparksMoved: 0, ccMoved: 0 };}
  const quote = repairQuote(item);
  if (!quote.needsRepair)
    {return { ok: false, reason: quote.reason, sparksMoved: 0, ccMoved: 0 };}
  let newBalance;
  try {
    newBalance = spendSparks(db, userId, quote.costSparks,
      `repair:${item?.id ?? item?.item_id ?? "gear"}`);
  } catch (e) {
    return { ok: false, reason: e.message, sparksMoved: 0, ccMoved: 0,
      itemUnchanged: true };
  }
  // Persistence of the restored durability stays with the caller's
  // gear-durability write path; this returns the repaired shape.
  return { ok: true, costSparks: quote.costSparks,
    sparksMoved: -quote.costSparks, ccMoved: 0, newSparksBalance: newBalance,
    repairedItem: { ...item,
      current_durability: item.max_durability },
    persistence: "caller gear-durability write (repairAll substrate)" };
}
export function classifyReward(origin) {
  const currency = currencyForProvenance(origin);
  if (!currency)
    {return { ok: false, origin: origin ?? null,
      reason: "unknown-provenance-never-guessed", ccMoved: 0 };}
  if (currency !== "sparks")
    {return { ok: false, origin, currency,
      reason: "concord-coin-territory-record-only-money-off",
      recordOnly: true, ccMoved: 0 };}
  return { ok: true, origin, currency: "sparks", ccMoved: 0 };
}
export function awardRewardSparks(db, { userId, origin, amount,
  flagOn = false, worldId = null } = {}) {
  if (!flagOn) {return { ok: false, reason: "cf.economy.servicesSparks-off",
    sparksMoved: 0, ccMoved: 0 };}
  const cls = classifyReward(origin);
  if (!cls.ok) return { ...cls, sparksMoved: 0 };
  const amt = Math.floor(Number(amount));
  if (!Number.isFinite(amt) || amt <= 0)
    {return { ok: false, reason: "invalid-amount", sparksMoved: 0, ccMoved: 0 };}
  const newBalance = awardSparks(db, userId, amt,
    `reward:${origin}`, worldId);
  return { ok: true, origin, amountSparks: amt, sparksMoved: amt,
    ccMoved: 0, newSparksBalance: newBalance };
}
