
// CI-16 Concord Exchange + lens marketplace. RECORD-ONLY: a
// listing records an asking price in CC; nothing settles, money
// is off, moneyMoved/ccMoved are 0 on every path. Licence gate
// enforced via asset-license-gate classifyProvenance: only
// tradeable artifacts list; blocked_pending, in_game_only (raw
// Mixamo), and unknown provenance are refused, never upgraded.
// Lens listings must name a lens id present in the caller-supplied
// B9 lens-registry id set (marketplace-lens-registry / concordia-
// lens-districts); unknown lens refused. Duplicate listing ids
// refused. Behind cf.economy.concordExchange (default OFF).
import { classifyProvenance } from "./asset-license-gate.js";
import { createHash } from "node:crypto";
export function exchangeListing({ sellerId = null, artifact = null,
    lensId = null, lensIds = [], priceCc = null,
    existingListingIds = [] } = {}) {
  if (!sellerId || !artifact?.id)
    {return { ok: false, reason: "missing-seller-or-artifact", moneyMoved: 0, ccMoved: 0 };}
  if (!Number.isFinite(priceCc) || priceCc < 0)
    {return { ok: false, reason: "price-cc-must-be-recorded-nonnegative", moneyMoved: 0, ccMoved: 0 };}
  if (lensId !== null && !lensIds.includes(lensId))
    {return { ok: false, reason: "lens-not-in-registry-refused", lensId, moneyMoved: 0, ccMoved: 0 };}
  const c = classifyProvenance(artifact);
  if (c.licenseClass !== "tradeable")
    {return { ok: false, reason: `licence-${c.licenseClass}-refused-not-upgraded`,
      licenseClass: c.licenseClass, isRawAsset: c.isRawAsset,
      moneyMoved: 0, ccMoved: 0 };}
  const listingId = "xchg_" + createHash("sha256")
    .update([sellerId, artifact.id, lensId ?? "", priceCc].join("|"))
    .digest("hex").slice(0, 16);
  if (existingListingIds.includes(listingId))
    {return { ok: false, reason: "duplicate-listing-refused", listingId,
      moneyMoved: 0, ccMoved: 0 };}
  return { ok: true, listing: { listingId, sellerId,
    artifactId: artifact.id, lensId, priceCc,
    licenseClass: c.licenseClass, recordOnly: true,
    settlement: "disabled-money-off", moneyMoved: 0, ccMoved: 0 } };
}
export function exchangeListings(inputs = []) {
  const listings = [], refused = [], seen = [];
  for (const input of inputs) {
    const r = exchangeListing({ ...input, existingListingIds: seen });
    if (r.ok) { listings.push(r.listing); seen.push(r.listing.listingId); }
    else refused.push({ reason: r.reason });
  }
  return { listings, refused, empty: listings.length === 0,
    counts: { listings: listings.length, refused: refused.length },
    moneyMoved: 0, ccMoved: 0, moneyOff: true };
}
