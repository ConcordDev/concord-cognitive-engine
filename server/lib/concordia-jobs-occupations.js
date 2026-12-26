
// SY-07 jobs, occupations, world-sim surfaces. Registry from the
// REAL npc-jobs JOB_TYPES (schedule per phase, archetype_match,
// room_type_needed) joined to a caller-supplied NPC archetype
// census (content/world/*/npcs*.json). Archetypes matching no
// job type are named unmatched — no occupation invented for
// them (generic fallback exists in substrate but is reported as
// fallback, not a match). Occupation state derives from the
// real getCurrentPhase + schedule table. World-sim surfaces are
// descriptors of where/when each occupation is observable.
// No earnings move here: ccMoved 0.
// Behind cf.world.jobsOccupations (default OFF).
import { JOB_TYPES, getCurrentPhase } from "./npc-jobs.js";
export function jobRegistry({ archetypeCensus = {} } = {}) {
  const jobs = Object.entries(JOB_TYPES).map(([id, def]) => ({
    id, archetypeMatch: def.archetype_match || [],
    schedule: def.schedule || {},
    roomTypeNeeded: def.room_type_needed ?? null,
    matchedNpcs: (def.archetype_match || [])
      .reduce((n, a) => n + (archetypeCensus[a] || 0), 0) }));
  const matched = new Set(jobs.flatMap((j) => j.archetypeMatch));
  const unmatched = Object.entries(archetypeCensus)
    .filter(([a]) => !matched.has(a))
    .map(([archetype, count]) => ({ archetype, count,
      fallback: "generic (substrate fallback, not a matched occupation)" }))
    .sort((a, b) => b.count - a.count);
  return { jobs, unmatched,
    counts: { jobTypes: jobs.length,
      censusArchetypes: Object.keys(archetypeCensus).length,
      censusNpcs: Object.values(archetypeCensus)
        .reduce((n, c) => n + c, 0),
      matchedNpcs: jobs.reduce((n, j) => n + j.matchedNpcs, 0),
      unmatchedArchetypes: unmatched.length,
      unmatchedNpcs: unmatched.reduce((n, u) => n + u.count, 0) },
    ccMoved: 0 };
}
export function occupationState({ jobId = null, tickCount = 0 } = {}) {
  const def = JOB_TYPES[jobId];
  if (!def) return { ok: false, reason: "unknown-job-refused", jobId };
  const phase = getCurrentPhase(tickCount);
  return { ok: true, jobId, phase,
    activity: def.schedule?.[phase] ?? null,
    roomTypeNeeded: def.room_type_needed ?? null,
    surface: { observableAt: def.room_type_needed ?? "outdoors-or-unplaced",
      phase, basis: "npc-jobs schedule table; placement is editor/world state, not claimed" },
    ccMoved: 0 };
}
