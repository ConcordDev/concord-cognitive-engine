
// AD-A06 observe objective (server validation). Observe is already
// a client-reported type in quests/quest-report.js (owner decision
// 2026-10-26: server accepts for accepted quest + real objective +
// current world, rate-limited). This layer adds what that path
// cannot check today: the report must match an AUTHORED observe
// objective (content/quests/*.json shape {id,type:"observe",
// target,required_count,world_id?}) and, when the server knows both
// positions, the player must be within observe radius of the
// target. Radius has no source value: tuningPending proposal.
// Unknown positions => "position-unverified" named on the result —
// validation never claims a check it did not perform. Cooldown
// reuses REPORT_COOLDOWN_MS. Behind cf.quest.observeObjective.
import { REPORT_COOLDOWN_MS } from "./quests/quest-report.js";
export const OBSERVE_TUNING = Object.freeze({
  radiusM: 30, tuningPending: true, cooldownMs: REPORT_COOLDOWN_MS });
export function authoredObserveObjectives(quest) {
  return (quest?.objectives ?? []).filter((o) => o?.type === "observe");
}
export function validateObserveReport({ quest, objectiveId = null,
  target, playerWorldId, playerPos = null, targetPos = null,
  lastReportAtMs = null, nowMs = 0, tuning = OBSERVE_TUNING } = {}) {
  const objectives = authoredObserveObjectives(quest);
  if (!objectives.length)
    {return { ok: false, reason: "quest-has-no-observe-objective" };}
  const obj = objectives.find((o) =>
    (objectiveId ? o.id === objectiveId : true) && o.target === target);
  if (!obj) {return { ok: false, reason: "observe-target-not-authored",
    authoredTargets: objectives.map((o) => o.target) };}
  if (obj.world_id && playerWorldId && obj.world_id !== playerWorldId)
    {return { ok: false, reason: "not-in-objective-world",
      objectiveWorld: obj.world_id, playerWorldId };}
  if (lastReportAtMs !== null
      && nowMs - lastReportAtMs < tuning.cooldownMs)
    {return { ok: false, reason: "rate_limited",
      cooldownMs: tuning.cooldownMs };}
  const finite = (v) => v && [v.x, v.y, v.z].every(Number.isFinite);
  let positionCheck = "position-unverified";
  let distanceM = null;
  if (finite(playerPos) && finite(targetPos)) {
    distanceM = Math.hypot(playerPos.x - targetPos.x,
      playerPos.y - targetPos.y, playerPos.z - targetPos.z);
    if (distanceM > tuning.radiusM)
      {return { ok: false, reason: "target-out-of-observe-radius",
        distanceM, radiusM: tuning.radiusM,
        radiusTuningPending: tuning.tuningPending };}
    positionCheck = "within-radius";
  }
  return { ok: true, objectiveId: obj.id, target: obj.target,
    requiredCount: obj.required_count ?? 1, positionCheck, distanceM,
    // Shape the existing authority consumes (quest-report.js):
    report: { type: "observe", target: obj.target } };
}
