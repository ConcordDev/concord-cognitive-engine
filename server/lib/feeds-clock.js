// server/lib/feeds-clock.js
//
// News and the live feeds (stocks, coins, weather, health, ...) are only fetched by the
// heartbeat. When the heartbeat is off because the memory watchdog paused it, or because a
// pause was once saved by mistake, nothing fetched them: News said "warming" for days and
// GET /api/realtime/feed/:feed answered "not_fetched_yet". These are small HTTP reads with
// their own cache, budgets and back-off, so they get a clock for exactly that case.
//
//   heartbeat on                 the heartbeat runs them; the clock does nothing
//   off, paused for memory       the clock runs them, except at "critical"
//   off, and nobody switched it  the same
//   off, switched off by a person  nothing runs
//
// It starts none of the other heartbeat jobs, makes no model calls and saves no DTUs.
// Same rules as lib/consolidation-clock.js.

import { heartbeatOffReason } from "./consolidation-clock.js";

/** Five 15-second heartbeat ticks: the cadence both feed jobs have on the heartbeat. */
export const FEEDS_CLOCK_MS = 75_000;
export const FEEDS_CLOCK_TICKS = 5;

/** One look at the clock. `run(tick)` is called only when nothing else will fetch the feeds. */
export function feedsClockTick({ STATE, tick = 0, run, memoryLevel = () => "normal" }) {
  const off = heartbeatOffReason(STATE);
  if (!off) return { ran: false, reason: "heartbeat_runs_it" };
  if (off === "switched_off") return { ran: false, reason: off };
  if (memoryLevel() === "critical") return { ran: false, reason: "memory_critical" };
  run(tick);
  return { ran: true, reason: off };
}
