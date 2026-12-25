
// CP-W07 Hub towns (4) with district roles. No canon Hub town
// names exist in the tree, so none are fabricated: the four
// towns are a labelled derived grouping of the real layout
// districts — plaza, market, academy, industrial as cores, with
// observatory and riverside attached to their nearest core
// centroid (derivation recorded). District roles are the
// layout's conceptsByDistrict verbatim. Settlement-role coverage
// maps real building types onto settlements.js
// SETTLEMENT_COMPOSITION roles; a role with no building is
// reported missing, never invented as staffed.
// Behind cf.hub.towns (default OFF).
import { deriveMetro } from "./concordia-hub-metro.js";
import { SETTLEMENT_COMPOSITION } from "./settlements.js";
export const TOWN_CORES = Object.freeze(["concordia-hub:plaza",
  "concordia-hub:market", "concordia-hub:academy",
  "concordia-hub:industrial"]);
const BUILDING_ROLE = Object.freeze({ forge: "blacksmith",
  market: "merchant", trading_floor: "merchant", auction_house: "merchant",
  inn: "innkeeper", workshop: "builder", mill: "miller",
  sanctuary: "healer", watch_house: "guard" });
  // warehouse/depot/powerhouse map to no SETTLEMENT_COMPOSITION role:
  // they contribute no role rather than an invented "laborer" role.
export function deriveTowns(layout) {
  const metro = deriveMetro(layout);
  const byId = new Map(metro.districts.map((d) => [d.id, d]));
  const towns = TOWN_CORES.map((core) => ({ townId: `town:${core}`,
    coreDistrict: core, role: byId.get(core)?.concept ?? null,
    districts: [core], derivation: "derived grouping; not a canon town name" }));
  for (const d of metro.districts) {
    if (TOWN_CORES.includes(d.id) || !d.centroid) continue;
    let best = null;
    for (const t of towns) {
      const c = byId.get(t.coreDistrict)?.centroid;
      if (!c) continue;
      const distM = Math.hypot(d.centroid.x - c.x, d.centroid.z - c.z);
      if (!best || distM < best.distM) best = { town: t, distM };
    }
    if (best) { best.town.districts.push(d.id);
      best.town.attached = [...(best.town.attached || []),
        { district_id: d.id, distM: best.distM,
          basis: "nearest core centroid" }]; }
  }
  const buildings = layout?.buildings || [];
  for (const t of towns) {
    t.districtRoles = t.districts.map((id) =>
      ({ district_id: id, role: byId.get(id)?.concept ?? null }));
    t.buildingCount = buildings
      .filter((b) => t.districts.includes(b.district_id)).length;
    const present = new Set(buildings
      .filter((b) => t.districts.includes(b.district_id))
      .map((b) => BUILDING_ROLE[b.building_type]).filter(Boolean));
    t.settlementRoles = { present: [...present].sort(),
      missing: Object.keys(SETTLEMENT_COMPOSITION)
        .filter((r) => !present.has(r)).sort(),
      basis: "building_type -> SETTLEMENT_COMPOSITION role; missing = no building, not staffed" };
  }
  return { towns,
    counts: { towns: towns.length,
      districtsCovered: towns.reduce((s, t) => s + t.districts.length, 0),
      buildingsCovered: towns.reduce((s, t) => s + t.buildingCount, 0) } };
}
