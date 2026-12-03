// server/lib/idle-budget.js
//
// IDLE-01 (GB-1540): the idle-life throttle's hard half. idle-behavior's
// weights make idle actions deterministic-first by construction; this
// module is the guarantee behind them — a per-citizen per-day model-call
// budget, counted in the database so it survives restarts (the 5-minute
// cooldown it complements lives in an in-process Map and resets).
//
// One counter row per (citizen, day) also classifies every idle tick's
// outcome, so the 90/10 split the ticket requires is a query over these
// rows — model-carried idle actions ÷ all idle actions — not an estimate
// derived from the weights.
//
// The budget value is an operational parameter (office-set at 12/day,
// env-overridable); the mechanism does not depend on it.
//
// AI cost controls (2026-12-03): two caps, both per UTC day and both read
// from the database on every call, so an admin changes them without a deploy
// (lib/ai-cost-settings.js; ai_cost.set_setting):
//   citizens.idle_calls_per_citizen_daily  per citizen (precedence: DB
//                                          setting > CONCORD_IDLE_DAILY_BUDGET > 12)
//   citizens.idle_calls_platform_daily     all citizens together, a hard
//                                          ceiling (DB setting > CONCORD_IDLE_PLATFORM_DAILY > 6000)
// The check and the spend run in one BEGIN IMMEDIATE transaction, so two
// processes sharing the DB file cannot both take the last call. A cap that
// cannot be checked (no DB, read-only replica, missing table) refuses: the
// citizen goes quiet, it never spends unchecked.

import { getStoredSetting, SETTINGS } from "./ai-cost-settings.js";

export const IDLE_DAILY_BUDGET_DEFAULT = 12;

export function idleDailyBudget(env = process.env) {
  const n = Number(env.CONCORD_IDLE_DAILY_BUDGET);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : IDLE_DAILY_BUDGET_DEFAULT;
}

export const IDLE_PLATFORM_DAILY_DEFAULT = SETTINGS["citizens.idle_calls_platform_daily"].default;

function envInt(v) {
  const n = Number(v);
  return v !== undefined && v !== "" && Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
}

/** Effective caps with where each number came from ("db" | "env" | "default"). */
export function idleCaps(db, env = process.env) {
  const pick = (key, envName, dflt) => {
    const stored = getStoredSetting(db, key);
    if (stored !== null) return { value: stored, source: "db" };
    const e = envInt(env[envName]);
    if (e !== null) return { value: e, source: "env" };
    return { value: dflt, source: "default" };
  };
  return {
    perCitizen: pick("citizens.idle_calls_per_citizen_daily", "CONCORD_IDLE_DAILY_BUDGET", IDLE_DAILY_BUDGET_DEFAULT),
    platform: pick("citizens.idle_calls_platform_daily", "CONCORD_IDLE_PLATFORM_DAILY", IDLE_PLATFORM_DAILY_DEFAULT),
  };
}

/** UTC day key (YYYY-MM-DD) for a timestamp. */
export function idleDayKey(ts = Date.now()) {
  return new Date(ts).toISOString().slice(0, 10);
}

let _ensured = new WeakSet();

export function ensureIdleTables(db) {
  if (!db || _ensured.has(db)) return !!db;
  try {
    db.prepare(`
      CREATE TABLE IF NOT EXISTS emergent_idle_daily (
        emergent_id TEXT NOT NULL,
        day TEXT NOT NULL,
        model_calls INTEGER NOT NULL DEFAULT 0,
        deterministic_actions INTEGER NOT NULL DEFAULT 0,
        budget_blocks INTEGER NOT NULL DEFAULT 0,
        cooldown_blocks INTEGER NOT NULL DEFAULT 0,
        degenerate_skips INTEGER NOT NULL DEFAULT 0,
        last_sample_sig TEXT,
        PRIMARY KEY (emergent_id, day)
      )
    `).run();
    // Same shape as migration 525's ai_usage_daily (created there on a migrated DB).
    db.prepare(`
      CREATE TABLE IF NOT EXISTS ai_usage_daily (
        scope TEXT NOT NULL, subject TEXT NOT NULL, day TEXT NOT NULL,
        calls INTEGER NOT NULL DEFAULT 0, tokens INTEGER NOT NULL DEFAULT 0, refused INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (scope, subject, day)
      )
    `).run();
    _ensured.add(db);
    return true;
  } catch {
    return false;
  }
}

function bump(db, emergentId, day, column) {
  try {
    db.prepare(`
      INSERT INTO emergent_idle_daily (emergent_id, day, ${column})
      VALUES (?, ?, 1)
      ON CONFLICT(emergent_id, day) DO UPDATE SET ${column} = ${column} + 1
    `).run(emergentId, day);
  } catch { /* counters never break the tick */ }
}

const OUTCOME_COLUMNS = {
  model: "model_calls",
  deterministic: "deterministic_actions",
  budget: "budget_blocks",
  cooldown: "cooldown_blocks",
  degenerate: "degenerate_skips",
};

/** Classify one idle tick's outcome. Classes: model | deterministic | budget | cooldown | degenerate. */
export function recordIdleOutcome(db, emergentId, cls, ts = Date.now()) {
  if (!db || !emergentId || !OUTCOME_COLUMNS[cls]) return;
  if (!ensureIdleTables(db)) return;
  bump(db, emergentId, idleDayKey(ts), OUTCOME_COLUMNS[cls]);
}

/** Model calls spent by this citizen today (UTC day). */
export function idleModelCallsToday(db, emergentId, ts = Date.now()) {
  if (!db || !emergentId || !ensureIdleTables(db)) return 0;
  try {
    const row = db.prepare(
      "SELECT model_calls FROM emergent_idle_daily WHERE emergent_id = ? AND day = ?",
    ).get(emergentId, idleDayKey(ts));
    return row?.model_calls || 0;
  } catch { return 0; }
}

export const PLATFORM_SCOPE = "citizen_idle";

/** Platform-wide idle model calls (and refusals) today. */
export function idlePlatformToday(db, ts = Date.now()) {
  if (!db || !ensureIdleTables(db)) return { calls: 0, refused: 0 };
  try {
    const row = db.prepare("SELECT calls, refused FROM ai_usage_daily WHERE scope = ? AND subject = '*' AND day = ?").get(PLATFORM_SCOPE, idleDayKey(ts));
    return { calls: row?.calls || 0, refused: row?.refused || 0 };
  } catch { return { calls: 0, refused: 0 }; }
}

/**
 * Spend one idle model call against the citizen's cap and the platform cap.
 * @returns {{ ok: boolean, reason?: "budget"|"platform_cap"|"cap_unavailable" }}
 */
export function trySpendIdleModelCallDetailed(db, emergentId, budget = undefined, ts = Date.now()) {
  if (!emergentId) return { ok: false, reason: "cap_unavailable" };
  if (!db || !ensureIdleTables(db)) return { ok: false, reason: "cap_unavailable" };
  const caps = idleCaps(db);
  const perCitizen = budget === undefined ? caps.perCitizen.value : budget;
  const day = idleDayKey(ts);
  let began = false;
  try {
    db.exec("BEGIN IMMEDIATE");
    began = true;
    const mine = idleModelCallsToday(db, emergentId, ts);
    const all = idlePlatformToday(db, ts).calls;
    let reason = null;
    if (mine >= perCitizen) reason = "budget";
    else if (all >= caps.platform.value) reason = "platform_cap";
    if (reason) {
      bump(db, emergentId, day, "budget_blocks");
      db.prepare(`
        INSERT INTO ai_usage_daily (scope, subject, day, refused) VALUES (?, '*', ?, 1)
        ON CONFLICT(scope, subject, day) DO UPDATE SET refused = refused + 1
      `).run(PLATFORM_SCOPE, day);
    } else {
      bump(db, emergentId, day, "model_calls");
      db.prepare(`
        INSERT INTO ai_usage_daily (scope, subject, day, calls) VALUES (?, '*', ?, 1)
        ON CONFLICT(scope, subject, day) DO UPDATE SET calls = calls + 1
      `).run(PLATFORM_SCOPE, day);
    }
    db.exec("COMMIT");
    return reason ? { ok: false, reason } : { ok: true };
  } catch {
    if (began) { try { db.exec("ROLLBACK"); } catch { /* already rolled back */ } }
    return { ok: false, reason: "cap_unavailable" };
  }
}

/** Boolean form: true when the call is admitted (and counted). */
export function trySpendIdleModelCall(db, emergentId, budget = undefined, ts = Date.now()) {
  return trySpendIdleModelCallDetailed(db, emergentId, budget, ts).ok;
}

/** What the admin status endpoint shows: effective caps and today's use. */
export function idleCapStatus(db, ts = Date.now()) {
  const caps = idleCaps(db);
  const today = idlePlatformToday(db, ts);
  return {
    day: idleDayKey(ts),
    perCitizenDaily: caps.perCitizen,
    platformDaily: caps.platform,
    platformCallsToday: today.calls,
    platformRefusedToday: today.refused,
    platformCapReached: today.calls >= caps.platform.value,
  };
}

/** The citizen's last observe-sample signature (IDLE-02's repeat leg). */
export function lastIdleSampleSig(db, emergentId, ts = Date.now()) {
  if (!db || !emergentId || !ensureIdleTables(db)) return null;
  try {
    const row = db.prepare(
      "SELECT last_sample_sig FROM emergent_idle_daily WHERE emergent_id = ? AND day = ?",
    ).get(emergentId, idleDayKey(ts));
    return row?.last_sample_sig || null;
  } catch { return null; }
}

export function setIdleSampleSig(db, emergentId, sig, ts = Date.now()) {
  if (!db || !emergentId || !ensureIdleTables(db)) return;
  try {
    db.prepare(`
      INSERT INTO emergent_idle_daily (emergent_id, day, last_sample_sig)
      VALUES (?, ?, ?)
      ON CONFLICT(emergent_id, day) DO UPDATE SET last_sample_sig = excluded.last_sample_sig
    `).run(emergentId, idleDayKey(ts), sig);
  } catch { /* never break the tick */ }
}

/**
 * The 90/10 measurement: model-carried vs deterministic idle actions over
 * a trailing window of whole UTC days (including today).
 * @returns {{model: number, deterministic: number, modelShare: number|null}}
 */
export function idleSplit(db, days = 1, ts = Date.now()) {
  if (!db || !ensureIdleTables(db)) return { model: 0, deterministic: 0, modelShare: null };
  try {
    const keys = [];
    for (let i = 0; i < Math.max(1, days); i++) keys.push(idleDayKey(ts - i * 86400_000));
    const placeholders = keys.map(() => "?").join(",");
    const row = db.prepare(`
      SELECT COALESCE(SUM(model_calls), 0) AS model,
             COALESCE(SUM(deterministic_actions), 0) AS deterministic
      FROM emergent_idle_daily WHERE day IN (${placeholders})
    `).get(...keys);
    const model = row?.model || 0;
    const deterministic = row?.deterministic || 0;
    const total = model + deterministic;
    return { model, deterministic, modelShare: total ? model / total : null };
  } catch {
    return { model: 0, deterministic: 0, modelShare: null };
  }
}
