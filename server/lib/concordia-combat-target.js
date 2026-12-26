
// SY-C01 unified combat target. ONE pure resolver shared by server
// (authority) and mirrored in C# (UnifiedCombatTarget.cs) for client
// prediction, so melee/ranged/magic/creature targeting cannot drift
// into per-system rules. Eligibility rejections are named, scoring
// weights are tuning-pending proposals (no targeting tuning in
// tree), tie-break is deterministic by id. GATE-1: which live
// systems consume this resolver is the gate decision — building the
// resolver does not switch any consumer. Behind
// cf.combat.unifiedTarget (default OFF) on the client hello.
export const TARGET_TUNING = Object.freeze({
  maxRangeM: 60,          // proposal
  maxAngleDeg: 75,        // proposal: crosshair cone half-angle
  distanceWeight: 0.6,    // proposal
  angleWeight: 0.4,       // proposal
  stickyBonus: 0.15,      // proposal: current target hysteresis
  tuningPending: true,
});
export function resolveTarget({ selfId, candidates = [],
  currentTargetId = null, friendlyFire = false,
  tuning = TARGET_TUNING } = {}) {
  const rejected = [];
  const eligible = [];
  for (const c of candidates) {
    const reject = (reason) => rejected.push({ id: c?.id ?? null, reason });
    if (!c || typeof c.id !== "string" ||
        !Number.isFinite(c.distanceM) || !Number.isFinite(c.angleDeg)) {
      reject("invalid-candidate"); continue;
    }
    if (c.id === selfId) { reject("self"); continue; }
    if (!c.alive) { reject("dead"); continue; }
    if (!c.hostile && !friendlyFire) { reject("friendly"); continue; }
    if (c.distanceM > tuning.maxRangeM) { reject("out-of-range"); continue; }
    if (Math.abs(c.angleDeg) > tuning.maxAngleDeg) { reject("outside-angle"); continue; }
    if (c.lineOfSight === false) { reject("no-line-of-sight"); continue; }
    let score = tuning.distanceWeight * (c.distanceM / tuning.maxRangeM)
      + tuning.angleWeight * (Math.abs(c.angleDeg) / tuning.maxAngleDeg);
    if (c.id === currentTargetId) score -= tuning.stickyBonus;
    eligible.push({ id: c.id, score });
  }
  eligible.sort((a, b) => a.score - b.score || (a.id < b.id ? -1 : 1));
  return {
    targetId: eligible.length ? eligible[0].id : null,
    score: eligible.length ? eligible[0].score : null,
    eligible, rejected,
    tuningPending: true,
    gate: "GATE-1: consumer adoption undecided; resolver only, no live system switched",
  };
}
