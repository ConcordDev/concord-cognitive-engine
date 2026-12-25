// server/lib/free-brain-budget.js
//
// Daily budget for the free conscious brain: Concord's own shared, hosted
// conscious model. Checked in the inference dispatch path (lib/byo-router.js
// brainChat / plannerBrainChat, and ctx.llm.chat's local path in server.js)
// immediately before a call reaches the shared brain.
//
//   per user          conscious_free.user_daily_calls          (default 300)
//   no user attached  conscious_free.unattributed_daily_calls  (default 2000, one shared bucket)
//   platform total    conscious_free.platform_daily_calls      (default 20000, hard ceiling)
//
// The caps are DB-backed admin settings (lib/ai-cost-settings.js), read on
// every check, so a change applies without a deploy. The counters live in
// ai_usage_daily (migration 525, scope 'conscious_free'), shared by every
// process on the DB file. Check-and-count is one BEGIN IMMEDIATE transaction,
// so two processes cannot both take the last call.
//
// When a budget is spent the call is refused (throttled) with a clear message
// and the time until the UTC day resets. It is never re-routed: no paid
// provider, no free-cloud router, nothing silent. If the budget cannot be
// checked (no DB, read-only replica, missing table) the call is refused too.

import { getSetting, dayKey } from "./ai-cost-settings.js";
import { aiAllowanceSpent } from "./ai-allowance.js";
import { currentAiCaller } from "./ai-caller.js";
import { ownKeyProvider } from "./own-key.js";

export const FREE_BRAIN_SCOPE = "conscious_free";
const UNATTRIBUTED = "unattributed";

function subjectFor(userId) {
  const u = userId == null ? "" : String(userId);
  return u && u !== "anon" && u !== "system" ? u : UNATTRIBUTED;
}

function msUntilUtcMidnight(ts) {
  const d = new Date(ts);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1) - ts;
}

const MESSAGES = {
  free_brain_daily_limit: "You've used today's free Concord brain allowance. It resets at 00:00 UTC. Add your own model key in Settings > Brains to keep going now.",
  free_brain_platform_limit: "Concord's free brain has reached today's platform-wide limit. It resets at 00:00 UTC. Add your own model key in Settings > Brains to keep going now.",
  free_brain_budget_unavailable: "Concord's free brain can't check its daily allowance right now, so it isn't taking requests. Try again shortly.",
};

function refusal(error, ts) {
  return { ok: false, error, message: MESSAGES[error], retryAfterMs: error === "free_brain_budget_unavailable" ? 60_000 : msUntilUtcMidnight(ts) };
}

function capsFor(db, subject) {
  return {
    subject: getSetting(db, subject === UNATTRIBUTED ? "conscious_free.unattributed_daily_calls" : "conscious_free.user_daily_calls"),
    platform: getSetting(db, "conscious_free.platform_daily_calls"),
  };
}

function usage(db, subject, day) {
  const row = db.prepare("SELECT calls, refused, tokens FROM ai_usage_daily WHERE scope = ? AND subject = ? AND day = ?").get(FREE_BRAIN_SCOPE, subject, day);
  return { calls: row?.calls || 0, refused: row?.refused || 0, tokens: row?.tokens || 0 };
}

const BUMP_SQL = {
  calls: "INSERT INTO ai_usage_daily (scope, subject, day, calls) VALUES (?, ?, ?, 1) ON CONFLICT(scope, subject, day) DO UPDATE SET calls = calls + 1",
  refused: "INSERT INTO ai_usage_daily (scope, subject, day, refused) VALUES (?, ?, ?, 1) ON CONFLICT(scope, subject, day) DO UPDATE SET refused = refused + 1",
};

function bump(db, subject, day, column) {
  db.prepare(BUMP_SQL[column]).run(FREE_BRAIN_SCOPE, subject, day);
}

/**
 * Admit (and count) one free conscious-brain call, or refuse it.
 * @returns {{ ok: true, subject: string } | { ok: false, error: string, message: string, retryAfterMs: number }}
 */
export function admitFreeBrainCall(db, { userId = null, ts = Date.now() } = {}) {
  if (!db) return refusal("free_brain_budget_unavailable", ts);
  const caller = currentAiCaller() || (userId && userId !== "system" ? { userId: String(userId) } : null);
  // Their own key will answer (lib/ai-checkpoint.js): nothing of Concord's is spent.
  if (caller && !caller.ownKeyBypass && ownKeyProvider(db, caller.userId, "conscious")) return { ok: true, subject: caller.userId };
  // Today's AI allowance is gone: say so before the call instead of after.
  const spent = aiAllowanceSpent(db, caller, ts);
  if (spent) return { ...spent, error: `free_brain_${spent.error}` };
  const subject = subjectFor(userId);
  const day = dayKey(ts);
  let began = false;
  try {
    const caps = capsFor(db, subject);
    db.exec("BEGIN IMMEDIATE");
    began = true;
    const mine = usage(db, subject, day).calls;
    const all = usage(db, "*", day).calls;
    let error = null;
    if (mine >= caps.subject) error = "free_brain_daily_limit";
    else if (all >= caps.platform) error = "free_brain_platform_limit";
    const column = error ? "refused" : "calls";
    bump(db, subject, day, column);
    bump(db, "*", day, column);
    db.exec("COMMIT");
    return error ? refusal(error, ts) : { ok: true, subject, counted: true };
  } catch {
    if (began) { try { db.exec("ROLLBACK"); } catch { /* already rolled back */ } }
    return refusal("free_brain_budget_unavailable", ts);
  }
}

/** Hand an admitted call back, when another call will answer the same message. */
export function releaseFreeBrainCall(db, admitted, ts = Date.now()) {
  if (!db || !admitted?.counted) return;
  const day = dayKey(ts);
  try {
    const stmt = db.prepare("UPDATE ai_usage_daily SET calls = MAX(0, calls - 1) WHERE scope = ? AND subject = ? AND day = ?");
    db.transaction(() => { stmt.run(FREE_BRAIN_SCOPE, admitted.subject, day); stmt.run(FREE_BRAIN_SCOPE, "*", day); })();
  } catch { /* the count stays one high */ }
}

/** Add the tokens an admitted call used (for the status view; never blocks). */
export function recordFreeBrainTokens(db, userId, tokens, ts = Date.now()) {
  const n = Math.max(0, Math.floor(Number(tokens) || 0));
  if (!db || !n) return;
  const day = dayKey(ts);
  try {
    const stmt = db.prepare("UPDATE ai_usage_daily SET tokens = tokens + ? WHERE scope = ? AND subject = ? AND day = ?");
    stmt.run(n, FREE_BRAIN_SCOPE, subjectFor(userId), day);
    stmt.run(n, FREE_BRAIN_SCOPE, "*", day);
  } catch { /* status only */ }
}

/** Shape a refusal as a brainChat / ollamaChat result. */
export function refusalAsChatResult(r, extra = {}) {
  return { ok: false, text: "", toolCalls: [], tokensIn: 0, tokensOut: 0, provider: "concord_default", model: "unknown", error: r.error, message: r.message, retryAfterMs: r.retryAfterMs, ...extra };
}

/** Effective caps and today's use, for ai_cost.status. */
export function freeBrainStatus(db, ts = Date.now()) {
  const day = dayKey(ts);
  let platform = { calls: 0, refused: 0, tokens: 0 };
  let unattributed = { calls: 0, refused: 0, tokens: 0 };
  let usersAtLimit = 0;
  const userCap = getSetting(db, "conscious_free.user_daily_calls");
  try {
    platform = usage(db, "*", day);
    unattributed = usage(db, UNATTRIBUTED, day);
    usersAtLimit = db.prepare("SELECT COUNT(*) n FROM ai_usage_daily WHERE scope = ? AND day = ? AND subject NOT IN ('*', ?) AND calls >= ?").get(FREE_BRAIN_SCOPE, day, UNATTRIBUTED, userCap).n;
  } catch { /* no table: zeros */ }
  const platformCap = getSetting(db, "conscious_free.platform_daily_calls");
  return {
    day,
    userDailyCalls: userCap,
    unattributedDailyCalls: getSetting(db, "conscious_free.unattributed_daily_calls"),
    platformDailyCalls: platformCap,
    platformCallsToday: platform.calls,
    platformRefusedToday: platform.refused,
    platformTokensToday: platform.tokens,
    unattributedCallsToday: unattributed.calls,
    usersAtLimitToday: usersAtLimit,
    platformCapReached: platform.calls >= platformCap,
  };
}
