// Concord Code budgets (CC-PL-11) and device-usage accounting (CC-SBX-08).
//
// Dutch Q2: execution is open to everyone and runs on the member's device, so
// there is NO paid minutes cap and nothing here bills. What stays:
//   - a per-run budget sized by tier, enforced by the existing cockpit engine
//     (a run that reaches it PAUSES with `budget:<reason>`; it never fails);
//   - per-user admission: the lane pool (2 CHEAP, 1 MID, 1 STRONG, plan §2.6)
//     and a soft daily model-token limit per tier. Over either, the ticket
//     stays queued (`budget:pool` / `budget:daily_tokens`) until the next slot
//     or the next UTC day. Never a failure;
//   - device usage is recorded for the metrics panel, with no cap.
// All caps are visible through budgetView() for the API.

export const POOL_DEFAULT = Object.freeze({ CHEAP: 2, MID: 1, STRONG: 1 });
export const DAILY_TOKENS_DEFAULT = Object.freeze({ CHEAP: 300_000, MID: 600_000, STRONG: 600_000 });
export const RUN_BUDGET = Object.freeze({
  CHEAP: Object.freeze({ maxSteps: 12, maxToolCalls: 24, maxModelCalls: 24, maxTokensIn: 60_000, wallMs: 15 * 60_000 }),
  MID: Object.freeze({ maxSteps: 30, maxToolCalls: 60, maxModelCalls: 60, maxTokensIn: 200_000, wallMs: 30 * 60_000 }),
  STRONG: Object.freeze({ maxSteps: 60, maxToolCalls: 120, maxModelCalls: 120, maxTokensIn: 400_000, wallMs: 60 * 60_000 }),
});
// Soft limits the browser runner applies so one tab or phone is not melted.
// Advisory: shown in the API, enforced client-side, never a billing cap.
export const DEVICE_SOFT = Object.freeze({ maxConcurrentRuns: 1, maxRunWallMs: 120_000, maxOutputBytes: 1_000_000 });

const pos = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.floor(n) : null; };
const known = (tier) => Object.prototype.hasOwnProperty.call(POOL_DEFAULT, tier);

/** Caps for this environment. CONCORD_CODE_POOL_<TIER>, CONCORD_CODE_DAILY_TOKENS_<TIER>. */
export function caps(env = process.env) {
  const pool = {};
  const dailyTokens = {};
  for (const t of Object.keys(POOL_DEFAULT)) {
    pool[t] = Math.min(8, pos(env[`CONCORD_CODE_POOL_${t}`]) ?? POOL_DEFAULT[t]);
    dailyTokens[t] = pos(env[`CONCORD_CODE_DAILY_TOKENS_${t}`]) ?? DAILY_TOKENS_DEFAULT[t];
  }
  return { pool, dailyTokens };
}

/** The cockpit run budget for a code_ticket run. `ccTier` rides along so usage can be summed by tier. */
export function codeTicketBudget(tier) {
  if (!known(tier)) throw new Error(`unknown tier: ${tier}`);
  return { ...RUN_BUDGET[tier], ccTier: tier };
}

export function utcDayStart(nowSec) {
  return nowSec - (nowSec % 86400);
}

/**
 * Admission for one more ticket at a tier. Never a failure: a refusal means
 * "stay queued", with when to look again.
 * @param {{ tier:string, activeByTier?:object, tokensTodayByTier?:object, now?:number, env?:object }} a
 */
export function admit({ tier, activeByTier = {}, tokensTodayByTier = {}, now = Math.floor(Date.now() / 1000), env = process.env } = {}) {
  if (!known(tier)) return { ok: false, reason: "budget:unknown_tier", resumable: false };
  const c = caps(env);
  if ((activeByTier[tier] || 0) >= c.pool[tier]) return { ok: false, reason: "budget:pool", resumable: true, resumeAt: null };
  if ((tokensTodayByTier[tier] || 0) >= c.dailyTokens[tier]) {
    return { ok: false, reason: "budget:daily_tokens", resumable: true, resumeAt: utcDayStart(now) + 86400 };
  }
  return { ok: true };
}

/** Active code_ticket runs and today's model tokens, by tier, from cockpit_runs. */
export function usageByTier(db, userId, now = Math.floor(Date.now() / 1000)) {
  const activeByTier = { CHEAP: 0, MID: 0, STRONG: 0 };
  const tokensTodayByTier = { CHEAP: 0, MID: 0, STRONG: 0 };
  const since = utcDayStart(now);
  const rows = db.prepare(
    "SELECT status, budget_json, usage_json, created_at FROM cockpit_runs WHERE user_id = ? AND surface = 'code_ticket' AND (created_at >= ? OR status IN ('planned','running','awaiting_confirm','verifying'))",
  ).all(String(userId), since);
  for (const r of rows) {
    let tier = null;
    let usage = {};
    try { tier = JSON.parse(r.budget_json || "{}").ccTier; } catch { /* unreadable budget: not counted */ }
    try { usage = JSON.parse(r.usage_json || "{}"); } catch { /* unreadable usage: zero */ }
    if (!known(tier)) continue;
    if (["planned", "running", "awaiting_confirm", "verifying"].includes(r.status)) activeByTier[tier] += 1;
    if (r.created_at >= since) tokensTodayByTier[tier] += (Number(usage.tokensIn) || 0) + (Number(usage.tokensOut) || 0);
  }
  return { activeByTier, tokensTodayByTier };
}

/** Record one device run (CC-SBX-08). Accounting only: there is no cap and no billing. */
export function recordDeviceUsage(db, { userId, ticketId = null, kind, language = null, wallMs = 0, tests = 0, now = Math.floor(Date.now() / 1000) } = {}) {
  if (!userId || !kind) return { ok: false, reason: "invalid_input" };
  const clamp = (n, max) => Math.max(0, Math.min(max, Math.floor(Number(n) || 0)));
  db.prepare("INSERT INTO cc_device_usage (user_id, ticket_id, kind, language, wall_ms, tests, at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(String(userId), ticketId, String(kind).slice(0, 40), language ? String(language).slice(0, 20) : null, clamp(wallMs, 3_600_000), clamp(tests, 100_000), now);
  return { ok: true };
}

export function deviceUsage(db, userId, sinceSec = 0) {
  const r = db.prepare("SELECT COUNT(*) runs, COALESCE(SUM(wall_ms),0) wall_ms, COALESCE(SUM(tests),0) tests FROM cc_device_usage WHERE user_id = ? AND at >= ?").get(String(userId), sinceSec);
  return { runs: r.runs, deviceMinutes: Math.round((r.wall_ms / 60000) * 100) / 100, tests: r.tests, hostCostUsd: 0 };
}

/** Everything the API shows about budgets for one member. */
export function budgetView(db, userId, { now = Math.floor(Date.now() / 1000), env = process.env } = {}) {
  const c = caps(env);
  const u = usageByTier(db, userId, now);
  return {
    pool: c.pool,
    dailyTokens: c.dailyTokens,
    runBudget: RUN_BUDGET,
    active: u.activeByTier,
    tokensToday: u.tokensTodayByTier,
    resetsAt: utcDayStart(now) + 86400,
    device: { cap: null, soft: DEVICE_SOFT, today: deviceUsage(db, userId, utcDayStart(now)) },
    note: "Soft limits. Reaching one pauses or queues; it never fails a ticket. Tests run on your device; there is no paid minutes cap.",
  };
}
