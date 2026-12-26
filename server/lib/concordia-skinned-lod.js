
// PF-P09 skinned NPC LOD + animator culling. Tiers derive from
// the PF-02 quality-profile radii (QualityProfiles.cs plan
// table): inside L3 = full skinned + animator; L3..L2 = skinned
// LOD, animator at reduced rate; beyond L2 = animator culled
// (impostor/hidden is editor presentation). Ultra's skinned cap
// is plan-unset ("more") and stays null here — never invented.
// Under a cap, nearest NPCs animate first; culled NPCs are
// named in the result, never silently dropped. Job clips name
// real Mixamo manifest rows; jobs without one are gaps.
// Behind cf.perf.skinnedLod (default OFF).
export const LOD_PROFILES = Object.freeze({
  "Q-Web2": { l3M: 60, l2M: 250, maxSkinned: 30 },
  "Q-WebGPU": { l3M: 100, l2M: 400, maxSkinned: 40 },
  "Q-Desktop": { l3M: 200, l2M: 800, maxSkinned: 100 },
  "Q-Desktop-Ultra": { l3M: 300, l2M: 1200, maxSkinned: null },
});
export function tierForDistance(profileId, distanceM) {
  const p = LOD_PROFILES[profileId];
  if (!p) return { ok: false, reason: "unknown-profile", profileId };
  if (!Number.isFinite(distanceM) || distanceM < 0)
    {return { ok: false, reason: "bad-distance", distanceM };}
  if (distanceM <= p.l3M) {return { ok: true, tier: "L3-full",
    animator: "full", skinned: true };}
  if (distanceM <= p.l2M) {return { ok: true, tier: "L2-lod",
    animator: "reduced-rate", skinned: true };}
  return { ok: true, tier: "beyond-L2", animator: "culled",
    skinned: false, note: "impostor/hidden presentation is editor work" };
}
export const JOB_CLIPS = Object.freeze({
  farmer: "Digging.fbx", gardener: "Watering.fbx",
  fisher: "Fishing_Idle.fbx", scribe: "Writing.fbx",
  clerk: "Typing.fbx", musician: "Guitar_Playing.fbx",
  innkeeper: "Drinking.fbx",
});
export const JOB_CLIP_GAPS = Object.freeze(["blacksmith", "miner", "guard"]);
export function cullAnimators(npcs = [], profileId = "Q-Web2") {
  const p = LOD_PROFILES[profileId];
  if (!p) return { ok: false, reason: "unknown-profile", profileId };
  const evaluated = npcs.map((n) => ({ id: n.id, job: n.job ?? null,
    distanceM: n.distanceM, ...tierForDistance(profileId, n.distanceM),
    jobClip: JOB_CLIPS[n.job] ?? null,
    jobClipGap: JOB_CLIP_GAPS.includes(n.job) }))
    .sort((a, b) => a.distanceM - b.distanceM);
  const animating = [], culled = [];
  for (const n of evaluated) {
    if (!n.ok || n.animator === "culled") { culled.push(n); continue; }
    if (p.maxSkinned !== null && animating.length >= p.maxSkinned) {
      culled.push({ ...n, animator: "culled",
        cullReason: `over ${profileId} maxSkinned ${p.maxSkinned} (nearest-first)` });
      continue;
    }
    animating.push(n);
  }
  return { ok: true, profileId, maxSkinned: p.maxSkinned,
    animating, culled,
    counts: { total: npcs.length, animating: animating.length,
      culled: culled.length } };
}
