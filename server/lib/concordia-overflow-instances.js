
// MU-05 overflow instances per cell. When a cell's population
// exceeds capacity, newcomers assign to overflow instances
// deterministically: stable hash of userId picks among open
// overflow slots, so resume lands on the same instance.
// Party members assign with the leader's instance (kept
// together) when partyInstance supplied. Capacity is a
// tuning-pending proposal — MU-01 in-process numbers do NOT
// establish it. Presence continuity: cell key unchanged,
// instance id suffixes it, so AOI/presence derivation carries
// over per instance. Behind cf.net.overflowInstances (OFF =
// everyone primary, legacy).
export const OVERFLOW_TUNING = Object.freeze({
  cellCapacity: 100, tuningPending: true,
  note: "proposal only; real capacity needs gateway load test" });
function hashId(s) { let h = 2166136261;
  for (const c of String(s)) { h ^= c.codePointAt(0);
    h = Math.imul(h, 16777619); } return h >>> 0; }
export function assignCellInstance({ cellKey, userId, population = 0,
    partyInstance = null, enabled = false,
    tuning = OVERFLOW_TUNING } = {}) {
  if (!cellKey || !userId) return { ok: false, reason: "missing-ids" };
  if (!enabled || population < tuning.cellCapacity)
    {return { ok: true, cellKey, instanceId: `${cellKey}#0`,
      overflow: false, mode: enabled ? "under-capacity" : "legacy-primary" };}
  if (partyInstance) {return { ok: true, cellKey,
    instanceId: partyInstance, overflow: true, mode: "party-together" };}
  const overflowCount = Math.floor(population / tuning.cellCapacity);
  const slot = 1 + (hashId(userId) % overflowCount);
  return { ok: true, cellKey, instanceId: `${cellKey}#${slot}`,
    overflow: true, mode: "deterministic-hash", overflowCount,
    capacityTuningPending: true };
}
export function presenceKey(assignment) {
  return assignment && assignment.ok ? assignment.instanceId : null;
}
