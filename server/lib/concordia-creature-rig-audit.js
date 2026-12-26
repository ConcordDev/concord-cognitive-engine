
// AN-06 creature rig audit + retarget. Audit input is real
// metadata: content/species-taxonomy.json (33 species with
// topology/clade/diet) and creatures.json topology_hint rows.
// Rig family derives from topology; clip evidence comes from the
// Mixamo clips manifest rows handed in — that set is humanoid, so
// quadruped/serpentine/aquatic families report missing rigs by
// name instead of pretending coverage. Retarget: same topology
// direct, winged_biped->biped partial (wings unrigged, named),
// aquatic/serpentine to humanoid refused. Behind
// cf.anim.creatureRigAudit (default OFF).
export const TOPOLOGY_RIG = Object.freeze({
  humanoid: "biped", winged_biped: "winged-biped",
  quadruped: "quadruped", winged_quadruped: "winged-quadruped",
  polyped: "polyped", serpentine: "serpentine", eel: "aquatic-eel",
  fish: "aquatic-fish", shark: "aquatic-shark",
  cephalopod: "cephalopod", amorphous: "amorphous" });
const CLIP_EVIDENCE = Object.freeze({
  biped: ["Walking.fbx", "Breathing_Idle.fbx"],
  "winged-biped": ["Flying.fbx", "Walking.fbx"] });
export function auditCreatureRigs({ species = {}, creatureRows = [],
  clipRows = [] } = {}) {
  const clipNames = new Set((clipRows ?? []).map((c) => c?.name));
  const byTopology = {};
  const entries = [];
  const add = (id, topology, source) => {
    const rig = TOPOLOGY_RIG[topology] ?? null;
    byTopology[topology ?? "unknown"] =
      (byTopology[topology ?? "unknown"] ?? 0) + 1;
    const evidence = (CLIP_EVIDENCE[rig] ?? [])
      .filter((c) => clipNames.has(c));
    entries.push({ id, topology: topology ?? null, rig, source,
      clipEvidence: evidence,
      rigStatus: !rig ? "unknown-topology-named"
        : evidence.length ? "clips-evidenced"
        : "missing-rig-clips-named" });
  };
  for (const [id, row] of Object.entries(species ?? {}))
    {add(id, row?.topology, "species-taxonomy");}
  for (const row of creatureRows ?? [])
    {add(row?.id, row?.topology_hint, "creatures.json");}
  const missingByRig = {};
  for (const e of entries) {if (e.rigStatus !== "clips-evidenced")
    {missingByRig[e.rig ?? "unknown"] =
      (missingByRig[e.rig ?? "unknown"] ?? 0) + 1;}}
  return { entries, byTopology, missingByRig,
    counts: { total: entries.length,
      evidenced: entries.filter(
        (e) => e.rigStatus === "clips-evidenced").length,
      missing: entries.filter(
        (e) => e.rigStatus === "missing-rig-clips-named").length,
      unknownTopology: entries.filter(
        (e) => e.rigStatus === "unknown-topology-named").length },
    honestEmpty: entries.length === 0 };
}
export function retargetRule(fromTopology, toTopology) {
  const from = TOPOLOGY_RIG[fromTopology], to = TOPOLOGY_RIG[toTopology];
  if (!from || !to)
    {return { ok: false, reason: "unknown-topology",
      fromTopology, toTopology };}
  if (from === to) return { ok: true, mode: "direct", from, to };
  if (from === "winged-biped" && to === "biped")
    {return { ok: true, mode: "partial", from, to,
      unrigged: ["wings"], note: "wing bones have no biped target; named" };}
  if (from.startsWith("aquatic") || from === "serpentine"
      || from === "cephalopod" || from === "amorphous")
    {return { ok: false, reason: "no-humanoid-retarget-for-family",
      from, to };}
  return { ok: false, reason: "cross-family-retarget-unproven", from, to,
    note: "needs editor rig work; not claimed headless" };
}
