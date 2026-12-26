
// AD-A07 relic / any_of / travel objectives (server authoritative).
// Authored shapes in content/quests:
//  - any_of with branches[] (onboarding obj_fc_play_branch:
//    branches {type,target,required_count}) and any_of target-only
//    choice objectives (brackish/sealed-record/southern-arc: target
//    names the choice, branches not authored in data).
//  - travel {target: "<world-id>"} (consolidation-stake,
//    handshake-revelation).
//  - relic: rewards.named_items[] {id,type:"relic",quantity}
//    (consolidation-stake stake_twin_ledger).
// Rules: any_of completes when ONE authored branch reaches its
// required_count from server progress; an unauthored branch report
// is refused; target-only any_of without authored choice ids is
// honest-unresolvable (data gap named, never auto-completed).
// Travel completes only when server-known liveWorldId equals the
// target; distance is summed from real position samples supplied
// by the server, never client-claimed. Relic completes only when
// a server inventory row holds the named item.
// Behind cf.quest.relicAnyOfTravel (default OFF).
export function evaluateAnyOf(objective, progress = {}) {
  // progress: {"<type>:<target>": count} from server records.
  const branches = objective?.branches;
  if (!Array.isArray(branches) || branches.length === 0)
    {return { complete: false, resolvable: false,
      reason: "any-of-branches-not-authored-honest-unresolvable",
      target: objective?.target ?? null };}
  for (const b of branches) {
    const count = progress[b.type + ":" + b.target] ?? 0;
    if (count >= (b.required_count ?? 1))
      {return { complete: true, resolvable: true,
        satisfiedBranch: { type: b.type, target: b.target, count } };}
  }
  return { complete: false, resolvable: true,
    branches: branches.map((b) => ({ type: b.type, target: b.target,
      count: progress[b.type + ":" + b.target] ?? 0,
      required: b.required_count ?? 1 })) };
}
export function validateAnyOfReport(objective, { type, target } = {}) {
  const branches = objective?.branches;
  if (!Array.isArray(branches) || branches.length === 0)
    {return { ok: false,
      reason: "any-of-branches-not-authored-honest-unresolvable" };}
  const branch = branches.find((b) => b.type === type && b.target === target);
  if (!branch) {return { ok: false, reason: "branch-not-authored",
    authored: branches.map((b) => b.type + ":" + b.target) };}
  return { ok: true, branch };
}
export function evaluateTravel(objective, { liveWorldId = null,
  positionSamples = [] } = {}) {
  if (objective?.type !== "travel" || !objective.target)
    {return { complete: false, reason: "not-a-travel-objective" };}
  const finite = (v) => v && [v.x, v.y, v.z].every(Number.isFinite);
  let distanceM = 0, segments = 0;
  const pts = positionSamples.filter(finite);
  for (let i = 1; i < pts.length; i++) {
    distanceM += Math.hypot(pts[i].x - pts[i-1].x,
      pts[i].y - pts[i-1].y, pts[i].z - pts[i-1].z);
    segments += 1;
  }
  const arrived = liveWorldId !== null && liveWorldId === objective.target;
  return { complete: arrived, targetWorld: objective.target,
    liveWorldId, distanceM, segments,
    reason: arrived ? "server-live-world-matches-target"
      : "not-arrived-server-world-differs" };
}
export function evaluateRelic(quest, inventoryRows = []) {
  const relics = (quest?.rewards?.named_items ?? [])
    .filter((i) => i?.type === "relic");
  if (!relics.length)
    {return { complete: false, resolvable: false,
      reason: "quest-names-no-relic" };}
  const held = new Map(inventoryRows.filter((r) => r?.item_id)
    .map((r) => [r.item_id, r.quantity ?? 0]));
  const results = relics.map((r) => ({ id: r.id,
    required: r.quantity ?? 1, held: held.get(r.id) ?? 0,
    satisfied: (held.get(r.id) ?? 0) >= (r.quantity ?? 1) }));
  return { complete: results.every((r) => r.satisfied),
    resolvable: true, relics: results };
}
