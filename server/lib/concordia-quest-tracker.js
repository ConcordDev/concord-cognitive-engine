
// AD-A03 tracker + waypoints (pure derivation over AD-A02 journal
// entries). Authored objectives in content/quests/*.json carry
// {id,type,target,required_count,description} — no coordinates (pinned
// by test against the real files) — so a waypoint exists only when the
// caller supplies a real position registry entry for the objective
// target (NPC/place position from server state). Missing coords report
// waypoint:null with a named reason; a point is never guessed from the
// target string. Distance/bearing are exact geometry when both the
// waypoint and player position are real. Behind cf.quest.tracker
// (default OFF).
export function trackedObjective(entry) {
  if (!entry?.objectives?.length) return null;
  return entry.objectives.find((o) => !o.done) ?? null;
}
export function buildTracker(entry, { positions = {}, playerPos = null } = {}) {
  if (!entry) return { ok: false, reason: "no-journal-entry" };
  const objective = trackedObjective(entry);
  if (!objective)
    {return { ok: true, questId: entry.questId, objective: null,
      state: entry.objectivesKnown ? "all-objectives-done" : "no-objectives-recorded",
      waypoint: null, waypointReason: "no-tracked-objective" };}
  const pos = positions[objective.target] ?? null;
  if (!pos || ![pos.x, pos.z].every(Number.isFinite))
    {return { ok: true, questId: entry.questId, objective,
      state: "tracking", waypoint: null,
      waypointReason: "no-objective-coords",
      note: "authored objectives carry no coords; position registry has no entry for target" };}
  const waypoint = { x: pos.x, y: Number.isFinite(pos.y) ? pos.y : null,
    z: pos.z, worldId: pos.worldId ?? null, target: objective.target };
  let distance = null, bearingDeg = null;
  if (playerPos && [playerPos.x, playerPos.z].every(Number.isFinite)) {
    const dx = waypoint.x - playerPos.x, dz = waypoint.z - playerPos.z;
    distance = Math.round(Math.hypot(dx, dz) * 10) / 10;
    bearingDeg = Math.round(
      ((Math.atan2(dx, dz) * 180 / Math.PI) + 360) % 360 * 10) / 10;
  }
  return { ok: true, questId: entry.questId, objective, state: "tracking",
    waypoint, waypointReason: null, distance, bearingDeg,
    distanceKnown: distance !== null };
}
export function trackerLine(tracker) {
  if (!tracker?.ok) return null;
  if (!tracker.objective) return tracker.state;
  const o = tracker.objective;
  const base = `${o.description ?? (o.type + " " + o.target)}`
    + ` ${Math.min(o.current, o.required)}/${o.required}`;
  return tracker.distanceKnown ? `${base} — ${tracker.distance}m` : base;
}
