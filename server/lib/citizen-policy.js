// server/lib/citizen-policy.js
//
// Citizen (emergent) creation controls and the dormant-citizen pause.
//
// Creation. Only human callers are gated; internal/system creation (boot
// seeding, governance) passes as before. Default mode is "admin": only an
// owner/admin/founder/sovereign account creates citizens. An admin can switch
// citizens.creation_mode to "quota" (lib/ai-cost-settings.js) to let members
// create within a per-member and a platform-wide daily quota, counted in
// citizen_creation_log. The capability is not removed, only gated.
//
// Dormancy (off by default: citizens.dormant_after_days = 0). With N > 0, a
// citizen no human has touched for N days makes no idle model calls. Nothing
// is deleted or deactivated: the citizen keeps its state and its free
// deterministic idle actions, and resumes the moment a human touches it
// (touchCitizen). A citizen never touched counts from its creation time.
//
// Fails closed: if the gate cannot read its tables, a member's creation is
// refused rather than allowed.

import { getSetting, dayKey, isInternalCaller, isPrivilegedActor } from "./ai-cost-settings.js";

const DAY_MS = 86_400_000;

/**
 * May this caller create a citizen right now?
 * @returns {{ ok: true, logAs?: string } | { ok: false, error: string, mode?: string }}
 */
export function admitCitizenCreation(db, ctx, ts = Date.now()) {
  if (isInternalCaller(ctx)) return { ok: true };
  const userId = ctx?.actor?.userId;
  if (!userId || userId === "anon") return { ok: false, error: "citizen_creation_requires_account" };
  if (isPrivilegedActor(ctx)) return { ok: true, logAs: String(userId) };
  const mode = getSetting(db, "citizens.creation_mode");
  if (mode !== "quota") return { ok: false, error: "citizen_creation_admin_only", mode };
  const day = dayKey(ts);
  let mine; let all;
  try {
    mine = db.prepare("SELECT COUNT(*) AS n FROM citizen_creation_log WHERE user_id = ? AND day = ?").get(String(userId), day).n;
    all = db.prepare("SELECT COUNT(*) AS n FROM citizen_creation_log WHERE day = ?").get(day).n;
  } catch {
    return { ok: false, error: "citizen_quota_unavailable", mode };
  }
  if (mine >= getSetting(db, "citizens.member_daily_quota")) return { ok: false, error: "citizen_quota_member_exhausted", mode };
  if (all >= getSetting(db, "citizens.global_daily_quota")) return { ok: false, error: "citizen_quota_global_exhausted", mode };
  return { ok: true, logAs: String(userId) };
}

/**
 * May this caller deactivate this citizen? Internal callers and admins may
 * deactivate any; a member only one they created (citizen_creation_log).
 * Fails closed: if the log cannot be read, a member is refused.
 * @returns {{ ok: true } | { ok: false, error: string }}
 */
export function admitCitizenDeactivation(db, ctx, emergentId) {
  if (isInternalCaller(ctx) || isPrivilegedActor(ctx)) return { ok: true };
  const userId = ctx?.actor?.userId;
  if (!userId || userId === "anon") return { ok: false, error: "citizen_deactivate_requires_account" };
  try {
    const row = db.prepare("SELECT 1 FROM citizen_creation_log WHERE emergent_id = ? AND user_id = ? LIMIT 1")
      .get(String(emergentId ?? ""), String(userId));
    return row ? { ok: true } : { ok: false, error: "citizen_deactivate_forbidden" };
  } catch {
    return { ok: false, error: "citizen_deactivate_forbidden" };
  }
}

/** Count a human-created citizen against the quotas. */
export function recordCitizenCreation(db, emergentId, userId, ts = Date.now()) {
  if (!db || !emergentId || !userId) return;
  try {
    db.prepare("INSERT INTO citizen_creation_log (emergent_id, user_id, day) VALUES (?, ?, ?)").run(String(emergentId), String(userId), dayKey(ts));
  } catch { /* the gate refuses on its own when the table is missing */ }
}

/** A human interacted with this citizen: it is not dormant. Ignores internal callers. */
export function touchCitizen(db, ctx, emergentId, ts = Date.now()) {
  if (!db || !emergentId || isInternalCaller(ctx)) return;
  const userId = ctx?.actor?.userId;
  if (!userId || userId === "system" || userId === "anon") return;
  try {
    db.prepare(`
      INSERT INTO citizen_activity (emergent_id, last_human_at) VALUES (?, ?)
      ON CONFLICT(emergent_id) DO UPDATE SET last_human_at = MAX(last_human_at, excluded.last_human_at)
    `).run(String(emergentId), Math.floor(ts));
  } catch { /* never break the macro */ }
}

/**
 * Is this citizen dormant (no idle model calls)? Always false while the
 * policy is off. On a read error it answers false: dormancy only ever
 * saves calls, the hard caps are what fail closed.
 */
export function isCitizenDormant(db, emergentId, ts = Date.now()) {
  if (!db || !emergentId) return false;
  const days = getSetting(db, "citizens.dormant_after_days");
  if (!days) return false;
  try {
    const touched = db.prepare("SELECT last_human_at FROM citizen_activity WHERE emergent_id = ?").get(String(emergentId));
    let since = touched?.last_human_at;
    if (since == null) {
      const reg = db.prepare("SELECT created_at FROM emergent_registry WHERE emergent_id = ?").get(String(emergentId));
      since = reg?.created_at;
    }
    if (since == null) return true; // unknown citizen, never touched: dormant
    return ts - Number(since) >= days * DAY_MS;
  } catch {
    return false;
  }
}
