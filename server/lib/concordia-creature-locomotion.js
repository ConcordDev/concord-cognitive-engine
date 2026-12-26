
// AN-F20 creature locomotion (all families). Gait family derives
// from topology with the same mapping concordia-creatures.js
// gaitKindFor uses. Clips resolve only against real Mixamo clip
// manifest rows handed in: the set is humanoid, so biped and
// winged resolve evidenced clips while quadruped / serpentine /
// aquatic / polyped / amorphous report named gaps — no clip is
// claimed that the manifest does not contain. Speed comes from
// the creature row's walkMps when present, else null
// tuning-pending. Runner motion proof-blocked-runner. Behind
// cf.anim.creatureLocomotion (default OFF).
export function gaitFamilyFor(topology) {
  const t = String(topology || "");
  if (t.startsWith("winged") || t === "avian") return "winged";
  if (["serpentine", "eel", "fish", "shark", "cephalopod"].includes(t))
    {return t;}
  if (t === "polyped") return "polyped";
  if (t === "amorphous") return "amorphous";
  if (t === "humanoid") return "biped";
  if (t === "quadruped") return "quadruped";
  return null;
}
const FAMILY_CLIPS = Object.freeze({
  biped: { idle: "Breathing_Idle.fbx", walk: "Walking.fbx",
    run: "Unarmed_Run_Forward.fbx", crouchWalk: "Crouch_Walk_Forward.fbx",
    sneak: "Sneak_Walk.fbx" },
  winged: { fly: "Flying.fbx", walk: "Walking.fbx",
    idle: "Breathing_Idle.fbx" },
  fish: { swim: "Swimming_To_Edge.fbx" },
  eel: { swim: "Swimming_To_Edge.fbx" } });
export function resolveLocomotion({ topology, clipRows = [],
  walkMps = null } = {}) {
  const family = gaitFamilyFor(topology);
  if (!family)
    {return { ok: false, reason: "unknown-topology", topology: topology ?? null };}
  const clipNames = new Set((clipRows ?? []).map((c) => c?.name));
  const wanted = FAMILY_CLIPS[family] ?? {};
  const clips = {}, gaps = [];
  for (const [slot, clip] of Object.entries(wanted)) {
    if (clipNames.has(clip)) clips[slot] = clip;
    else gaps.push({ slot, clip, reason: "clip-not-in-manifest" });
  }
  if (!Object.keys(wanted).length)
    {gaps.push({ slot: "all", clip: null,
      reason: `no ${family} locomotion clips in humanoid Mixamo set; gap named` });}
  return { ok: true, family, topology, clips, gaps,
    evidenced: Object.keys(clips).length > 0,
    walkMps: Number.isFinite(walkMps) ? walkMps : null,
    speedTuningPending: !Number.isFinite(walkMps),
    runnerMotion: "proof-blocked-runner" };
}
export function locomotionCoverage(topologies = [], clipRows = []) {
  const rows = [...new Set(topologies)].sort().map((topology) =>
    resolveLocomotion({ topology, clipRows }));
  return { rows, counts: { families: rows.length,
    evidenced: rows.filter((r) => r.evidenced).length,
    gapOnly: rows.filter((r) => r.ok && !r.evidenced).length } };
}
