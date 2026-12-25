// server/lib/consolidation-clock.js
//
// MEGA/HYPER consolidation used to live only inside the governor heartbeat, so
// when the memory watchdog paused the heartbeat, or a pause it had once saved
// kept the heartbeat from ever starting, consolidation stopped too and nothing
// said so. This gives it a clock for exactly that case.
//
//   heartbeat on                 the governor runs consolidation; the clock does nothing
//   off, paused for memory       the clock runs it when due, except at "critical"
//   off, and nobody switched it  the same, and health says "unexplained"
//   off, switched off by a person  nothing runs
//
// CONCORD_CONSOLIDATION_ON_LOW_MEMORY=0 still stops it on a small host.

/** Why the heartbeat is off: null (it is on), "memory_pause", "switched_off" or "unexplained". */
export function heartbeatOffReason(STATE) {
  if (STATE?.settings?.heartbeatEnabled !== false) return null;
  if (STATE._memoryPausedFeatures?.heartbeatEnabled) return "memory_pause";
  // Stamped by clearMemoryPause(), which every deliberate write goes through. An
  // "off" with no stamp predates it: a person's, or a pause that was saved by mistake.
  return STATE.settings.heartbeatSwitchedAt ? "switched_off" : "unexplained";
}

/** One look at the clock. `run` is only called when consolidation is due and nothing else will do it. */
export async function consolidationClockTick({ STATE, allowed, isDue, run, memoryLevel = () => "normal" }) {
  const off = heartbeatOffReason(STATE);
  if (!off) return { ran: false, reason: "governor_runs_it" };
  if (off === "switched_off") return { ran: false, reason: off };
  if (!allowed()) return { ran: false, reason: "not_on_this_host" };
  if (memoryLevel() === "critical") return { ran: false, reason: "memory_critical" };
  if (!(await isDue())) return { ran: false, reason: "not_due" };
  await run();
  return { ran: true, reason: off };
}

/** For admin and health status. */
export function consolidationStatus(STATE, { dtus = [], allowed = () => true } = {}) {
  const at = Number(STATE?.settings?.consolidationLastRunAt) || 0;
  let mega = 0, hyper = 0;
  for (const d of dtus) { if (d?.tier === "mega") mega++; else if (d?.tier === "hyper") hyper++; }
  return {
    consolidationLastRunAt: at ? new Date(at).toISOString() : null,
    consolidationRuns: allowed() && heartbeatOffReason(STATE) !== "switched_off",
    mega, hyper,
  };
}
