
// AD-A08 stealth_traverse objective (server validation). Authored
// objectives are real content/quests rows {type:"stealth_traverse",
// target} (onboarding marker_beyond_patrol "Reach the marker
// without triggering detection", sealed-record asbir_chamber).
// Completion requires SERVER detection state: a client claim alone
// is refused, a detected run is refused, and absent server state
// is named detection-unverified — never silently passed. Crouch
// state is recorded when the server knows it; no authored row
// requires crouch, so it is not invented as a gate. Detection
// threshold: authored text says "without triggering detection",
// so any triggered detection fails; maxDetection is carried for
// tuning. Behind cf.quest.stealthTraverse (default OFF).
export function authoredStealthObjectives(quest) {
  return (quest?.objectives ?? []).filter((o) => o?.type === "stealth_traverse");
}
export function validateStealthReport({ quest, objectiveId = null, target,
  serverState = null } = {}) {
  const objectives = authoredStealthObjectives(quest);
  if (!objectives.length)
    {return { ok: false, reason: "quest-has-no-stealth-traverse-objective",
      honestEmpty: true };}
  const obj = objectives.find((o) =>
    (objectiveId ? o.id === objectiveId : true) && o.target === target);
  if (!obj) {return { ok: false, reason: "stealth-target-not-authored",
    authoredTargets: objectives.map((o) => o.target) };}
  if (!serverState || typeof serverState !== "object"
      || typeof serverState.detected !== "boolean")
    {return { ok: false, reason: "detection-unverified",
      note: "server detection state required; client claim alone never passes" };}
  if (serverState.detected)
    {return { ok: false, reason: "detection-triggered",
      maxDetection: Number.isFinite(serverState.maxDetection)
        ? serverState.maxDetection : null };}
  return { ok: true, objectiveId: obj.id, target: obj.target,
    requiredCount: obj.required_count ?? 1,
    crouching: typeof serverState.crouching === "boolean"
      ? serverState.crouching : null,
    crouchKnown: typeof serverState.crouching === "boolean",
    maxDetection: Number.isFinite(serverState.maxDetection)
      ? serverState.maxDetection : null,
    report: { type: "stealth_traverse", target: obj.target } };
}
