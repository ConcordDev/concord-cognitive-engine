
// CP-W12 Sovereign Ruins: 6 full settlements (spec derivation).
// Input of record: CP-01 compiled specs (Resources/Concordia/World/
// sovereign-ruins/settlements.json, from Canon countries.json) plus
// authored NPC rows for faction population counts. Districts derive
// from npcAnchors, services ONLY from anchor kinds actually present
// (trade_zone -> trade, lore_anchor -> lore; any other kind is named
// unmapped, never assigned a service it does not declare). Output is
// settlement SPEC data — explicitly not a placed scene; in-world
// placement is runner/editor work (proof-blocked-runner).
// Behind cf.content.ruinsSettlements (default OFF).
export const ANCHOR_SERVICE = Object.freeze({
  trade_zone: "trade", lore_anchor: "lore" });
export function buildLandSettlements(specs = [], opts = {}) {
  const { land = null, expectedCount = null, npcs = [] } = opts;
  const list = Array.isArray(specs) ? specs : [];
  const npcByFaction = {};
  for (const n of Array.isArray(npcs) ? npcs : [])
    {if (n?.faction_id) {npcByFaction[n.faction_id] =
      (npcByFaction[n.faction_id] ?? 0) + 1;}}
  const seen = new Set(), duplicates = [], problems = [];
  const settlements = list.map((s) => {
    if (!s?.countryId) problems.push("spec without countryId");
    if (s?.countryId && seen.has(s.countryId)) duplicates.push(s.countryId);
    if (s?.countryId) seen.add(s.countryId);
    if (!s?.capital) problems.push(`${s?.countryId}: no capital in spec`);
    if (!s?.gate) problems.push(`${s?.countryId}: no gate/entry anchor in spec`);
    const anchors = Array.isArray(s?.npcAnchors) ? s.npcAnchors : [];
    const districts = anchors.map((a) => ({ anchorId: a.id, name: a.name,
      kind: a.kind ?? null, x: a.x, z: a.z,
      service: ANCHOR_SERVICE[a.kind] ?? null }));
    const unmappedKinds = [...new Set(districts
      .filter((d) => !d.service).map((d) => d.kind))];
    const services = [...new Set(districts.map((d) => d.service)
      .filter(Boolean))].sort();
    return { countryId: s?.countryId ?? null, name: s?.name ?? null,
      land: s?.land ?? land, grammar: s?.grammar ?? null,
      capital: s?.capital ?? null, gate: s?.gate ?? null,
      territoryRadius: s?.territoryRadius ?? null,
      preferredVisitOrder: s?.preferredVisitOrder ?? null,
      districts, services, unmappedAnchorKinds: unmappedKinds,
      neighbourRoads: Array.isArray(s?.neighbourRoads)
        ? s.neighbourRoads.map((r) => r.to) : [],
      unknownNeighbours: s?.unknownNeighbours ?? [],
      authoredNpcCount: npcByFaction[s?.factionId ?? s?.countryId] ?? 0,
      claim: "settlement spec data; not a placed scene" };
  }).sort((a, b) => String(a.countryId).localeCompare(String(b.countryId)));
  const countOk = expectedCount === null
    ? null : settlements.length === expectedCount;
  return { ok: problems.length === 0 && duplicates.length === 0
      && countOk !== false,
    land, settlements, duplicates, problems,
    counts: { settlements: settlements.length, expected: expectedCount,
      countReconciles: countOk,
      districts: settlements.reduce((n, s) => n + s.districts.length, 0),
      authoredNpcsMatched: settlements.reduce(
        (n, s) => n + s.authoredNpcCount, 0),
      roads: settlements.reduce((n, s) => n + s.neighbourRoads.length, 0) },
    missing: countOk === false
      ? [`expected ${expectedCount} settlements, spec file carries ${settlements.length}; none invented`] : [],
    provenance: "CP-01 settlements.json specs + authored NPC faction_id counts only",
    placement: "proof-blocked-runner" };
}
export function ruinsSettlements(specs, npcs) {
  return buildLandSettlements(specs,
    { land: "sovereign-ruins", expectedCount: 6, npcs });
}
