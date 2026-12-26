
// AD-A28 faction wars visible. War state comes ONLY from real
// records: diplomatic-graph edges whose relationship is exactly
// "war" (Sere: dovrane<->keshar), plus caller-supplied active
// war-campaign records (war-campaign.js shape). blood_feud,
// managed_parity, tension and rival_factions are rivalry/hostility
// — counted and named separately, NEVER promoted to war. Visible
// markers anchor at the factions' real settlement capitals when
// CP-01 specs are supplied; without specs coords are null, never
// invented. No war records = honest peace/empty state.
// Behind cf.play.factionWarsVisible (default OFF).
const HOSTILE_NOT_WAR = Object.freeze(
  ["blood_feud", "managed_parity", "tension", "rival"]);
export function factionWarsVisible({ diplomaticEdges = [],
    factions = [], warRecords = [], settlements = [] } = {}) {
  const capitalByFaction = new Map();
  for (const s of Array.isArray(settlements) ? settlements : [])
    {if (s?.capital && (s.factionId ?? s.countryId))
      {capitalByFaction.set(s.factionId ?? s.countryId,
        { name: s.capital.name ?? null,
          x: s.capital.x ?? null, z: s.capital.z ?? null });}}
  const wars = [], hostileNotWar = [];
  for (const e of Array.isArray(diplomaticEdges)
      ? diplomaticEdges : []) {
    if (!e?.from || !e?.to || !e?.relationship) continue;
    const row = { from: e.from, to: e.to,
      relationship: e.relationship,
      source: "diplomatic_graph edge" };
    if (e.relationship === "war") wars.push(row);
    else if (HOSTILE_NOT_WAR.includes(e.relationship))
      {hostileNotWar.push(row);}
  }
  for (const w of Array.isArray(warRecords) ? warRecords : []) {
    if (!w?.attackerRealmId || !w?.defenderRealmId) continue;
    if (w.status && w.status !== "active") continue;
    wars.push({ from: w.attackerRealmId, to: w.defenderRealmId,
      relationship: "war", source: "war-campaign record",
      campaignId: w.campaignId ?? w.id ?? null });
  }
  const rivalries = [];
  for (const f of Array.isArray(factions) ? factions : [])
    {for (const rival of f?.rival_factions ?? [])
      {rivalries.push({ from: f.id, to: rival,
        relationship: "rivalry-not-war" });}}
  const markers = wars.map((w) => ({
    markerId: `war:${[w.from, w.to].sort().join("|")}`,
    kind: "faction-war", factions: [w.from, w.to],
    source: w.source,
    anchors: [w.from, w.to].map((id) => ({
      factionId: id,
      capital: capitalByFaction.get(id) ?? null,
      coordsBasis: capitalByFaction.has(id)
        ? "real CP-01 settlement capital"
        : "no settlement spec supplied; coords not invented" })),
    visible: true }));
  markers.sort((a, b) => a.markerId.localeCompare(b.markerId));
  return { wars, markers, hostileNotWar,
    counts: { wars: wars.length, markers: markers.length,
      hostileNotWar: hostileNotWar.length,
      rivalriesNotWar: rivalries.length },
    rivalries,
    state: wars.length ? "war" : "peace",
    honestEmpty: wars.length === 0,
    emptyReason: wars.length === 0
      ? "no war records in supplied data; honest peace, no war invented"
      : null,
    placement: "proof-blocked-runner",
    claim: "war marker derivation data; render is runner work" };
}
