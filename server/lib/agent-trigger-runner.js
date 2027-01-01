// Background runner for Agents triggers.
//
// A trigger saves an agent, a goal and an interval. Until now nothing on the
// server fired one; a member had to press Run now. This runner fires due
// interval triggers with the browser closed, as the trigger's own owner (a
// member actor, never an internal owner role), within hard limits so runs
// can't pile up cost:
//
//   - off unless CONCORD_AGENT_TRIGGERS=1 on the server (off by default);
//   - off for each trigger unless its owner switched "Run on its own" on;
//   - no interval shorter than 15 minutes, whatever was saved;
//   - at most 24 automatic runs per member per day, and 5 per tick;
//   - an agent whose enforced token budget is spent is skipped.
//
// Each run goes through agents.fireSchedule, so it lands in the member's run
// history labelled "schedule:auto" and moves the same budget counter.

import { withoutOwnerPowers } from "./key-power.js";

export const AGENT_TRIGGERS_FLAG = "CONCORD_AGENT_TRIGGERS";
export const MIN_AUTO_INTERVAL_MS = 15 * 60_000;
export const MAX_AUTO_RUNS_PER_USER_PER_DAY = 24;
export const MAX_AUTO_RUNS_PER_TICK = 5;

export function triggersEnabled(env = process.env) {
  return String(env[AGENT_TRIGGERS_FLAG] || "") === "1";
}

const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);

function budgetSpent(a, userId, agentId) {
  const b = a.budgets instanceof Map ? a.budgets.get(userId)?.get?.(agentId) : null;
  return !!(b && b.enforce && (b.tokensUsed || 0) >= (b.tokenLimit || 0));
}

/** The triggers due now, oldest first. Pure: reads the agents state, changes nothing. */
export function dueTriggers(a, now = Date.now()) {
  const out = [];
  if (!a || !(a.schedules instanceof Map)) return out;
  for (const [userId, list] of a.schedules) {
    if (!userId || userId === "anon" || !Array.isArray(list)) continue;
    for (const sch of list) {
      if (!sch?.enabled || !sch.auto || sch.kind !== "interval") continue;
      const every = Math.max(MIN_AUTO_INTERVAL_MS, Number(sch.spec) || 0);
      const last = Date.parse(sch.lastFiredAt || sch.autoSince || sch.createdAt || "") || 0;
      if (now - last < every) continue;
      out.push({ userId, schedule: sch, dueSince: last + every });
    }
  }
  return out.sort((x, y) => x.dueSince - y.dueSince);
}

/**
 * Fire what's due. `fire(userId, scheduleId)` runs one trigger as that member
 * and resolves to the macro's { ok, ... } answer.
 */
export async function runDueTriggers({ state, fire, now = Date.now(), env = process.env } = {}) {
  if (!triggersEnabled(env)) return { ok: true, skipped: "flag_off", fired: 0 };
  const a = state?.agentsLens;
  if (!a || typeof fire !== "function") return { ok: true, skipped: "no_state", fired: 0 };
  if (!(a.autoRunDays instanceof Map)) a.autoRunDays = new Map(); // userId -> { day, count }
  const today = dayOf(now);
  const results = [];
  let fired = 0;
  for (const { userId, schedule } of dueTriggers(a, now)) {
    if (fired >= MAX_AUTO_RUNS_PER_TICK) break;
    const tally = a.autoRunDays.get(userId);
    const count = tally?.day === today ? tally.count : 0;
    if (count >= MAX_AUTO_RUNS_PER_USER_PER_DAY) { results.push({ id: schedule.id, skipped: "daily_limit" }); continue; }
    if (budgetSpent(a, userId, schedule.agentId)) { results.push({ id: schedule.id, skipped: "budget_spent" }); continue; }
    // Count it before the run so a slow run can't be started twice.
    a.autoRunDays.set(userId, { day: today, count: count + 1 });
    fired++;
    try {
      // Nobody is watching, so an unattended run never holds owner powers.
      const r = await withoutOwnerPowers(() => fire(userId, schedule.id));
      results.push({ id: schedule.id, ok: !!r?.ok, ...(r?.ok ? {} : { error: r?.error || "failed" }) });
      // A failed run still waits a full interval before trying again.
      if (!r?.ok) schedule.lastFiredAt = new Date(now).toISOString();
    } catch (e) {
      schedule.lastFiredAt = new Date(now).toISOString();
      results.push({ id: schedule.id, ok: false, error: String(e?.message || e) });
    }
  }
  return { ok: true, fired, results };
}
