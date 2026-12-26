
// CI-09 housing derivation over the player-housing.js substrate
// (audit: claimHouse joins land_claim+world_building+rooms,
// canVisit gates private/friends/public visibility; the substrate
// has NO rent and NO upkeep system and touches no currency — so
// this module invents neither: rent/upkeep are null with named
// reasons, and no CC or Sparks leg exists). Town anchoring
// validates against B8 deriveTowns district ids passed by the
// caller. Writes (claim/decorate/lock) remain substrate calls,
// caller-side behind cf.economy.housing (default OFF).
export const VISIBILITIES = Object.freeze(["private", "friends", "public"]);
export function housingDescriptor(house, { townDistrictIds = [] } = {}) {
  if (!house?.id) return { ok: false, reason: "missing-house-row-honest" };
  const districtId = house.district_id ?? house.districtId ?? null;
  const anchored = districtId !== null
    && townDistrictIds.includes(districtId);
  return { ok: true, house: { id: house.id,
    ownerId: house.user_id ?? house.ownerId ?? null,
    worldId: house.world_id ?? house.worldId ?? null,
    name: house.name ?? null,
    visibility: VISIBILITIES.includes(house.visibility)
      ? house.visibility : "private",
    visibilityDefaulted: !VISIBILITIES.includes(house.visibility),
    districtId, townAnchored: anchored,
    anchorReason: districtId === null ? "no-district-on-row-honest"
      : anchored ? null : "district-not-in-b8-towns",
    rent: null, rentReason: "no-rent-system-in-substrate-none-invented",
    upkeepSparks: null,
    upkeepReason: "no-upkeep-system-in-substrate-none-invented",
    ccMoved: 0, sparksMoved: 0 } };
}
export function housingAccess(house, { visitorId = null,
  friendIds = [] } = {}) {
  const d = housingDescriptor(house);
  if (!d.ok) return d;
  const h = d.house;
  if (visitorId && visitorId === h.ownerId)
    {return { ok: true, access: "owner", houseId: h.id };}
  if (h.visibility === "public")
    {return { ok: true, access: "visit-public", houseId: h.id,
      note: "locked rooms still gate via substrate lock tiers" };}
  if (h.visibility === "friends" && visitorId
      && friendIds.includes(visitorId))
    {return { ok: true, access: "visit-friend", houseId: h.id };}
  return { ok: false, access: "denied", houseId: h.id,
    reason: h.visibility === "private" ? "private-owner-only"
      : "friends-only-not-on-list" };
}
export function housingSummary(houses = [], opts = {}) {
  const rows = houses.map((h) => housingDescriptor(h, opts))
    .filter((r) => r.ok).map((r) => r.house);
  return { houses: rows, count: rows.length,
    anchored: rows.filter((h) => h.townAnchored).length,
    empty: rows.length === 0,
    emptyReason: rows.length === 0 ? "no-houses-honest-empty" : null,
    rentTotal: null, ccMoved: 0 };
}
