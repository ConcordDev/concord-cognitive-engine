
// AD-A24 ambient life density. Density derives ONLY from real NPC
// rows handed in plus their AD-A23 schedules: population is
// exactly the input count, never a fabricated ambient number.
// Active vs resting comes from the schedule block at the phase;
// the animated cap is PF-P09's LOD_PROFILES maxSkinned (Ultra is
// plan-unset null and stays null). Over-cap NPCs are named culled,
// nearest-first when distances are known. AU-03 fix (integration
// Phase 4): reducedMotion=true gates the animated set to zero —
// active NPCs render static (counts.static), population/activity
// derivation unchanged; default false keeps prior behaviour exact.
// Behind cf.world.ambientDensity (default OFF).
import { LOD_PROFILES } from "./concordia-skinned-lod.js";
import { deriveNpcSchedule, scheduleAtPhase }
  from "./concordia-npc-schedules.js";
const RESTING = new Set(["sleep", "rest"]);
export function ambientDensity({ npcs = [], daySeed = "day",
  phase = 0, profileId = "Q-Web2", reducedMotion = false } = {}) {
  const profile = LOD_PROFILES[profileId];
  if (!profile) return { ok: false, reason: "unknown-profile", profileId };
  const rows = Array.isArray(npcs) ? npcs : [];
  const evaluated = rows.map((npc) => {
    const schedule = deriveNpcSchedule(npc, daySeed);
    const at = schedule.ok ? scheduleAtPhase(schedule, phase) : null;
    return { id: npc?.id ?? null, archetype: npc?.archetype ?? null,
      activity: at?.activity_kind ?? null,
      locationKind: at?.location_kind ?? null,
      distanceM: Number.isFinite(npc?.distanceM) ? npc.distanceM : null,
      scheduleOk: schedule.ok };
  });
  const active = evaluated.filter((e) => e.activity
    && !RESTING.has(e.activity));
  const resting = evaluated.filter((e) => e.activity
    && RESTING.has(e.activity));
  const unknown = evaluated.filter((e) => !e.activity);
  const sortedActive = [...active].sort((a, b) =>
    (a.distanceM ?? Infinity) - (b.distanceM ?? Infinity));
  const cap = profile.maxSkinned;
  const motionOff = reducedMotion === true;
  const animated = motionOff ? []
    : cap === null ? sortedActive : sortedActive.slice(0, cap);
  const culled = motionOff ? sortedActive
    : cap === null ? [] : sortedActive.slice(cap);
  const byLocation = {};
  for (const e of active)
    {byLocation[e.locationKind] = (byLocation[e.locationKind] ?? 0) + 1;}
  return { ok: true, profileId, phase, cap,
    capNote: cap === null
      ? "Ultra maxSkinned plan-unset (PF-P09); no cap invented" : null,
    counts: { population: rows.length, active: active.length,
      resting: resting.length, unknown: unknown.length,
      animated: animated.length, culled: culled.length,
      static: motionOff ? active.length : 0 },
    reducedMotion: motionOff,
    motionNote: motionOff
      ? "reducedMotion: animated set gated to 0, active NPCs static"
      : null,
    byLocation, animatedIds: animated.map((e) => e.id),
    culledIds: culled.map((e) => e.id),
    honestEmpty: rows.length === 0,
    provenance: "input NPC rows + AD-A23 schedules only; no ambient population invented" };
}
