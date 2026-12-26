
// CI-10 guild halls. Existing substrate audited: guild-substrate.js
// (claimHallBuilding, hall_building_id on org_progression, XP curve,
// role-gated inventory) over world-organizations orgs. This layer
// derives hall records/access/anchors from caller-supplied real
// claim + membership records and B8 derived towns (concordia-hub-
// towns deriveTowns output shape). No claim record = no hall
// (honest-empty); unknown town/district anchor refused, coords
// never invented; access only from stated membership/officer
// facts. No CC rent: money off, ccMoved 0 always.
// Behind cf.city.guildHalls (default OFF).
export function guildHallRecord({ claim = null, towns = [],
    members = [] } = {}) {
  if (!claim?.orgId || !claim?.hallBuildingId)
    {return { ok: false, hall: null,
      reason: "no-hall-claim-record-honest-empty" };}
  const town = towns.find((t) => (t.districts || [])
    .includes(claim.districtId)) || null;
  if (claim.districtId && !town)
    {return { ok: false, hall: null,
      reason: "anchor-district-not-in-derived-towns-refused",
      districtId: claim.districtId };}
  const roster = members.filter((m) => m?.userId);
  return { ok: true, hall: { orgId: claim.orgId,
    hallBuildingId: claim.hallBuildingId,
    anchor: town ? { townId: town.townId, districtId: claim.districtId,
        derivation: town.derivation ?? "B8 derived town grouping" }
      : { townId: null, districtId: claim.districtId ?? null,
        note: "claim carries no district; anchor unplaced, none invented" },
    memberCount: roster.length,
    officerCount: roster.filter((m) => m.officer === true).length,
    rentCc: 0, ccMoved: 0, moneyOff: true } };
}
export function guildHallAccess({ hall = null, userId = null,
    members = [] } = {}) {
  if (!hall || !userId) {return { access: "none",
    reason: "no-hall-or-user" };}
  const m = members.find((x) => x?.userId === userId);
  if (!m) return { access: "visitor", reason: "not-a-member" };
  return m.officer === true
    ? { access: "officer", reason: "member with officer fact" }
    : { access: "member", reason: "member record" };
}
export function guildHalls({ claims = [], towns = [],
    membersByOrg = {} } = {}) {
  const halls = [], refused = [];
  for (const claim of claims) {
    const r = guildHallRecord({ claim, towns,
      members: membersByOrg[claim?.orgId] || [] });
    if (r.ok) halls.push(r.hall);
    else refused.push({ orgId: claim?.orgId ?? null, reason: r.reason });
  }
  return { halls, refused, empty: halls.length === 0,
    emptyReason: halls.length === 0
      ? "no-guild-hall-claims-honest-empty" : null,
    counts: { claims: claims.length, halls: halls.length,
      refused: refused.length },
    ccMoved: 0, moneyOff: true,
    substrate: "guild-substrate claimHallBuilding/hall_building_id; B8 deriveTowns anchors" };
}
