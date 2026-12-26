
// CP-W03 market + plaza district anchors. Anchors derive from the
// real city-layout.json buildings in the market (6) and plaza (9)
// districts — capacity is exactly those buildings, no invented
// stall rows. Assignment is record-only: it binds a vendor
// (CI-03, cf.econ.vendors) or storefront (CI-04, cf.econ.stores)
// id to an anchor; it moves no money (moneyMoved 0, CC record-
// only, Sparks gameplay-only and never charged here).
// Behind cf.hub.marketPlaza (default OFF).
export const ANCHOR_KINDS = Object.freeze(["stall", "storefront"]);
export function districtAnchors(layout, districtIds) {
  const wanted = new Set(districtIds);
  return (layout?.buildings || [])
    .filter((b) => wanted.has(b.district_id))
    .map((b) => ({ anchorId: `anchor:${b.id}`, buildingId: b.id,
      name: b.name, district_id: b.district_id,
      building_type: b.building_type, lens: b.lens ?? null,
      position: b.position }))
    .sort((a, b) => a.anchorId.localeCompare(b.anchorId));
}
export function createAnchorRegistry(layout) {
  const anchors = districtAnchors(layout,
    ["concordia-hub:market", "concordia-hub:plaza"]);
  const byId = new Map(anchors.map((a) => [a.anchorId, a]));
  const occupants = new Map(); // anchorId -> assignment record
  return {
    anchors: () => anchors.map((a) => ({ ...a,
      occupant: occupants.get(a.anchorId) ?? null })),
    capacity() {
      return { anchors: anchors.length, occupied: occupants.size,
        free: anchors.length - occupants.size,
        basis: "real market+plaza buildings in city-layout.json" };
    },
    assign({ anchorId, occupantId, kind } = {}) {
      if (!byId.has(anchorId)) return { ok: false, reason: "unknown-anchor", anchorId };
      if (!occupantId) return { ok: false, reason: "missing-occupant" };
      if (!ANCHOR_KINDS.includes(kind))
        {return { ok: false, reason: "unknown-kind", kinds: ANCHOR_KINDS };}
      if (occupants.has(anchorId))
        {return { ok: false, reason: "anchor-occupied",
          occupant: occupants.get(anchorId).occupantId };}
      const record = Object.freeze({ anchorId, occupantId, kind,
        recordOnly: true, moneyMoved: 0,
        integrationFlags: ["cf.econ.vendors", "cf.econ.stores"] });
      occupants.set(anchorId, record);
      return { ok: true, record };
    },
    release(anchorId) {
      return { ok: true, released: occupants.delete(anchorId) };
    },
  };
}
