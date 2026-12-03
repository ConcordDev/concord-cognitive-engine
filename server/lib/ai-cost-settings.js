// server/lib/ai-cost-settings.js
//
// Operator-tunable AI cost settings, stored in the database (migration 525,
// ai_cost_settings) so an admin can change them without a deploy, and every
// process that shares the DB file (writer, sim, HTTP workers) sees the same
// value on its next check. Values are read on every check; there is no cache
// to go stale.
//
// Every key is declared in SETTINGS with its default and a validator. An
// unknown key, or a value that fails validation, is refused. A stored value
// that no longer validates (hand-edited row) is ignored and the default is
// used, so a bad row can never open anything wider than the default.

const nonNegInt = (v) => Number.isInteger(v) && v >= 0 && v <= 10_000_000;
const oneOf = (...xs) => (v) => xs.includes(v);

/** key -> { default, valid(value), note } */
export const SETTINGS = Object.freeze({
  // Citizen creation by human callers (internal/system creation is never gated).
  //   "admin": only owner/admin/founder/sovereign accounts may create (default).
  //   "quota": members may create, within the two daily quotas below.
  "citizens.creation_mode": { default: "admin", valid: oneOf("admin", "quota"), note: "who may create citizens: admin | quota" },
  "citizens.member_daily_quota": { default: 1, valid: nonNegInt, note: "citizens one member may create per UTC day (quota mode)" },
  "citizens.global_daily_quota": { default: 20, valid: nonNegInt, note: "citizens all members together may create per UTC day (quota mode)" },
  // Dormant-citizen pause. 0 = off (default). N > 0: a citizen no human has
  // touched for N days makes no idle model calls until someone touches it.
  "citizens.dormant_after_days": { default: 0, valid: nonNegInt, note: "pause idle model calls for citizens untouched by a human for N days; 0 = off" },
  // Citizen idle-loop model-call caps (lib/idle-budget.js). Per UTC day. When a
  // cap is reached the citizens go quiet (free deterministic actions only) and
  // resume the next day or when an admin raises the cap.
  "citizens.idle_calls_per_citizen_daily": { default: 12, valid: nonNegInt, note: "idle model calls one citizen may make per UTC day" },
  "citizens.idle_calls_platform_daily": { default: 6000, valid: nonNegInt, note: "idle model calls all citizens together may make per UTC day (hard ceiling)" },
  // Free conscious-brain budget (lib/free-brain-budget.js): the shared,
  // Concord-hosted conscious brain, per UTC day. A user with their own working
  // key never spends it. When a budget is spent the call is refused with a
  // clear message and a retry time; it never switches to a paid provider.
  "conscious_free.user_daily_calls": { default: 300, valid: nonNegInt, note: "free conscious-brain calls one user may make per UTC day" },
  "conscious_free.unattributed_daily_calls": { default: 2000, valid: nonNegInt, note: "free conscious-brain calls with no user attached (system work), shared, per UTC day" },
  "conscious_free.platform_daily_calls": { default: 20000, valid: nonNegInt, note: "free conscious-brain calls everyone together may make per UTC day (hard ceiling)" },
});

/** Read one setting. Falls back to the default on a missing table/row or an invalid stored value. */
export function getSetting(db, key) {
  const spec = SETTINGS[key];
  if (!spec) throw new Error(`unknown_setting:${key}`);
  if (!db) return spec.default;
  try {
    const row = db.prepare("SELECT value_json FROM ai_cost_settings WHERE key = ?").get(key);
    if (!row) return spec.default;
    const v = JSON.parse(row.value_json);
    return spec.valid(v) ? v : spec.default;
  } catch {
    return spec.default;
  }
}

/** The stored value, or null when no valid row exists (so a caller can tell "set" from "default"). */
export function getStoredSetting(db, key) {
  const spec = SETTINGS[key];
  if (!spec || !db) return null;
  try {
    const row = db.prepare("SELECT value_json FROM ai_cost_settings WHERE key = ?").get(key);
    if (!row) return null;
    const v = JSON.parse(row.value_json);
    return spec.valid(v) ? v : null;
  } catch {
    return null;
  }
}

/** Every declared setting with its effective value and whether it is the default. */
export function listSettings(db) {
  return Object.entries(SETTINGS).map(([key, spec]) => {
    const value = getSetting(db, key);
    return { key, value, default: spec.default, isDefault: value === spec.default, note: spec.note };
  });
}

/** Write one setting. Refuses an unknown key or an invalid value; never throws. */
export function setSetting(db, key, value, updatedBy = null) {
  const spec = SETTINGS[key];
  if (!spec) return { ok: false, reason: "unknown_setting" };
  if (!spec.valid(value)) return { ok: false, reason: "invalid_value" };
  if (!db) return { ok: false, reason: "no_db" };
  try {
    db.prepare(`
      INSERT INTO ai_cost_settings (key, value_json, updated_by, updated_at)
      VALUES (?, ?, ?, unixepoch())
      ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_by = excluded.updated_by, updated_at = excluded.updated_at
    `).run(key, JSON.stringify(value), updatedBy ? String(updatedBy) : null);
    return { ok: true, key, value };
  } catch {
    return { ok: false, reason: "settings_table_missing" };
  }
}

/** UTC day key (YYYY-MM-DD). */
export function dayKey(ts = Date.now()) {
  return new Date(ts).toISOString().slice(0, 10);
}

const PRIVILEGED = new Set(["owner", "admin", "founder", "sovereign"]);

/** True for an internal/system caller (boot seeding, heartbeat ticks). */
export function isInternalCaller(ctx) {
  return ctx?.internal === true || ctx?.actor?.internal === true;
}

/** True for a privileged human (owner/admin/founder/sovereign). */
export function isPrivilegedActor(ctx) {
  return PRIVILEGED.has(String(ctx?.actor?.role || ""));
}
