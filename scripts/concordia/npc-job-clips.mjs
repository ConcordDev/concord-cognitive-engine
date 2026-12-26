
// AN-F19 NPC job animations. Job x phase (work/idle/talk) resolver
// over real Mixamo manifest clips; jobs whose work clip does not
// exist (woodcutter/smith/cook/sweeper — the AN-F17 gaps) stay
// null+named, never substituted with a neighbour verb. Idle falls
// back to Breathing_Idle and talk to Talking only where the job
// row says so explicitly. Behind cf.anim.npcJobs (default OFF);
// NPC scheduling/behaviour wiring is editor/P0-13 cross-lane.
// JS mirror of NpcJobClips.cs (mapped rows only).
const GAP = (verb) => `MISSING: no ${verb} clip in Mixamo 110 (AN-F17 gap; route AN-03/AN-04 Q9)`;
export const NPC_JOBS = {
  farmer:     { work: "Watering", idle: "Breathing_Idle", talk: "Talking" },
  digger:     { work: "Digging", idle: "Breathing_Idle", talk: "Talking" },
  fisher:     { work: "Fishing_Cast", idle: "Fishing_Idle", talk: "Talking" },
  scribe:     { work: "Writing", idle: "Sitting_Idle_Chair", talk: "Talking" },
  clerk:      { work: "Typing", idle: "Sitting_Idle_Chair", talk: "Talking" },
  merchant:   { work: "Pointing_Gesture", idle: "Breathing_Idle", talk: "Talking" },
  guard:      { work: "Sword_And_Shield_Block_Idle", idle: "Sword_And_Shield_Block_Idle", talk: "Talking" },
  musician:   { work: "Guitar_Playing", idle: "Breathing_Idle", talk: "Talking" },
  porter:     { work: "Lifting_Object", idle: "Breathing_Idle", talk: "Talking" },
  hauler:     { work: "Pushing", idle: "Breathing_Idle", talk: "Talking" },
  driver:     { work: "Driving", idle: "Sitting_Idle_Chair", talk: "Talking" },
  woodcutter: { work: null, idle: "Breathing_Idle", talk: "Talking", gap: GAP("chopping") },
  smith:      { work: null, idle: "Breathing_Idle", talk: "Talking", gap: GAP("hammering") },
  cook:       { work: null, idle: "Breathing_Idle", talk: "Talking", gap: GAP("cooking") },
  sweeper:    { work: null, idle: "Breathing_Idle", talk: "Talking", gap: GAP("sweeping") },
};
export function npcJobPlan({ job, phase = "work", flagOn = false } = {}) {
  if (!flagOn) return null;
  const row = NPC_JOBS[job];
  if (!row) return { clip: null, gap: "unknown-job" };
  if (!["work", "idle", "talk"].includes(phase))
    return { clip: null, gap: "unknown-phase" };
  const clip = row[phase];
  return { job, phase, clip, gap: clip ? null : (row.gap ?? GAP(`${job} ${phase}`)) };
}
export function jobCoverage(manifestNames) {
  const names = new Set(manifestNames);
  const mapped = [], missing = [], broken = [];
  let total = 0;
  for (const [job, row] of Object.entries(NPC_JOBS))
    for (const phase of ["work", "idle", "talk"]) {
      total++;
      const clip = row[phase];
      if (clip == null) missing.push(`${job}:${phase}`);
      else if (names.has(clip)) mapped.push(`${job}:${phase}`);
      else broken.push(`${job}:${phase}->${clip}`);
    }
  return { total, mapped, missing, broken };
}
