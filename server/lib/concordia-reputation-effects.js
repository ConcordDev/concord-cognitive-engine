
// AD-A26 reputation effects. Tier ladder is faction-reputation's
// real one (hated..exalted, tierToNumeric); modifier magnitudes
// have no source values in tree, so they are tuning-pending
// proposals, labelled on every result. Vendor application is
// flag-gated and Sparks-only: flag off returns the price
// unchanged (parity), a CC-denominated price is refused, and
// hated standing refuses the vendor interaction outright rather
// than pricing it. Behind cf.standing.effects (default OFF).
import { tierToNumeric } from "./faction-reputation.js";
export const TIER_PRICE_MODIFIER = Object.freeze({
  hated: null, // vendor refuses; no price
  hostile: 1.25, neutral: 1.0, friendly: 0.95,
  honored: 0.9, exalted: 0.85 });
export const EFFECTS_TUNING = Object.freeze({ tuningPending: true,
  note: "modifier magnitudes are proposals; tier ladder is real" });
export function reputationEffects(tier) {
  const known = tier in TIER_PRICE_MODIFIER;
  return { tier: known ? tier : "neutral",
    tierKnown: known,
    tierReason: known ? null : "unknown-tier-treated-neutral-labelled",
    priceModifier: known ? TIER_PRICE_MODIFIER[tier] : 1.0,
    vendorAccess: tier === "hated" ? "refused" : "allowed",
    tuningPending: true };
}
export function applyReputationPrice({ priceSparks, tier,
  flagOn = false, currency = "sparks" } = {}) {
  if (currency !== "sparks")
    {return { ok: false, reason: "cc-price-refused-sparks-only", ccMoved: 0 };}
  if (!Number.isFinite(priceSparks) || priceSparks < 0)
    {return { ok: false, reason: "invalid-price", ccMoved: 0 };}
  if (!flagOn)
    {return { ok: true, priceSparks, modifierApplied: 1,
      reason: "cf.standing.effects-off-price-unchanged-parity", ccMoved: 0 };}
  const eff = reputationEffects(tier);
  if (eff.vendorAccess === "refused")
    {return { ok: false, reason: "vendor-refuses-hated-standing",
      tier: eff.tier, ccMoved: 0 };}
  return { ok: true, basePriceSparks: priceSparks,
    priceSparks: Math.max(1, Math.round(priceSparks * eff.priceModifier)),
    modifierApplied: eff.priceModifier, tier: eff.tier,
    tuningPending: true, ccMoved: 0 };
}
export function reputationAccessGate({ tier, requiredTier = "neutral" } = {}) {
  const have = tierToNumeric(tier), need = tierToNumeric(requiredTier);
  return { ok: have >= need, tier: tier ?? null, requiredTier,
    reason: have >= need ? null : "standing-too-low" };
}
