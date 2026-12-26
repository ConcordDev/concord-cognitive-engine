
// AD-A23 NPC schedules (S11). Derivation over the real substrate:
// npc-routines.js composeScheduleForNpc (deterministic per
// npc+daySeed, 8 blocks of 3h) and world-clock segments. An
// archetype with no authored routine falls back to the substrate
// default — labelled here, never silent. Coverage is validated:
// exactly 8 blocks, each with activity+location kinds from the
// substrate vocabularies. AN-F19 job-animation clips are the
// PF-P09 JOB_CLIPS substrate (gaps named there). Behind
// cf.world.npcSchedules (default OFF).
import { composeScheduleForNpc } from "./npc-routines.js";
import { NPC_SCHEDULE_ARCHETYPES } from "./npc-schedules.js";
import { getDayPhase } from "./world-clock.js";
export const BLOCKS_PER_DAY = 8;
export function blockForPhase(phase) {
  const p = ((phase % 1) + 1) % 1;
  // world-clock phase 0 = dawn; npc-routines block 0 = 00:00.
  // Dawn offset is not stated in either substrate, so the mapping
  // is labelled an assumption, not canon.
  return Math.floor(p * BLOCKS_PER_DAY) % BLOCKS_PER_DAY;
}
export function deriveNpcSchedule(npc, daySeed) {
  if (!npc?.id) return { ok: false, reason: "missing-npc-id" };
  const archetype = String(npc.archetype || "default").toLowerCase();
  const blocks = composeScheduleForNpc(npc, daySeed);
  const problems = [];
  if (blocks.length !== BLOCKS_PER_DAY)
    {problems.push(`expected ${BLOCKS_PER_DAY} blocks, got ${blocks.length}`);}
  for (const b of blocks)
    {if (!b.activity_kind || !b.location_kind)
      {problems.push(`block ${b.block_idx} missing activity/location`);}}
  return { ok: problems.length === 0, npcId: npc.id, archetype,
    archetypeKnownToScheduleLib: NPC_SCHEDULE_ARCHETYPES.includes(archetype),
    fallbackLabelled: !NPC_SCHEDULE_ARCHETYPES.includes(archetype)
      ? "archetype not in npc-schedules table; substrate default routine applies"
      : null,
    daySeed: String(daySeed), blocks, problems,
    phaseMapping: "assumption-labelled: phase 0 dawn mapped to block 0; substrates state no offset" };
}
export function scheduleAtPhase(schedule, phase) {
  if (!schedule?.ok) return null;
  const block = schedule.blocks[blockForPhase(phase)];
  return { ...block, segment: getDayPhase(((phase % 1) + 1) % 1) };
}
