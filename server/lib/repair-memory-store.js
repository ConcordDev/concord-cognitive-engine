// server/lib/repair-memory-store.js
//
// Maintenance A — durable Repair Memory. The cortex learns in-memory; this
// mirrors each learned pattern into the mig-030 `repair_knowledge` table so the
// learning + audit survive a restart (a cold cache falls back to the DB row).
// Isolated + guarded so it never breaks the in-memory path on a minimal build.

import crypto from "node:crypto";

function tableExists(db, name) {
  try { return !!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(name); }
  catch { return false; }
}

/** Upsert a learned pattern. key = hashPattern(errorPattern). Best-effort. */
export function persistRepairEntry(db, key, entry) {
  if (!db || !key || !entry) return false;
  if (!tableExists(db, "repair_knowledge")) return false;
  try {
    const fixDesc = typeof entry.fix === "string" ? entry.fix : JSON.stringify(entry.fix ?? null);
    const now = new Date().toISOString();
    const existing = db.prepare(`SELECT id FROM repair_knowledge WHERE id = ?`).get(key);
    if (existing) {
      db.prepare(`
        UPDATE repair_knowledge
           SET success_count = ?, failure_count = ?, fix_description = ?,
               symptoms = ?, last_used_at = ?
         WHERE id = ?
      `).run(
        Number(entry.successes || 0), Number(entry.failures || 0),
        fixDesc, String(entry.pattern || "").slice(0, 2000), now, key,
      );
    } else {
      db.prepare(`
        INSERT INTO repair_knowledge
          (id, category, issue_type, symptoms, fix_description, success_count, failure_count, last_used_at, created_at)
        VALUES (?, 'repair_memory', ?, ?, ?, ?, ?, ?, ?)
      `).run(
        key, String(entry.pattern || "").slice(0, 200), String(entry.pattern || "").slice(0, 2000),
        fixDesc, Number(entry.successes || 0), Number(entry.failures || 0), now, now,
      );
    }
    return true;
  } catch { return false; }
}

/** Drop one learned row. Used when the in-memory cap evicts that key. */
export function forgetRepairEntry(db, key) {
  if (!db || !key || !tableExists(db, "repair_knowledge")) return false;
  try {
    db.prepare(`DELETE FROM repair_knowledge WHERE id = ?`).run(key);
    return true;
  } catch { return false; }
}

/**
 * Load a persisted pattern back into the in-memory entry shape (or null).
 * Used by lookupRepairMemory when the in-memory cache is cold after a restart.
 */
export function loadRepairEntry(db, key) {
  if (!db || !key || !tableExists(db, "repair_knowledge")) return null;
  try {
    const row = db.prepare(`
      SELECT id, issue_type, symptoms, fix_description, success_count, failure_count
      FROM repair_knowledge WHERE id = ?
    `).get(key);
    if (!row) return null;
    const successes = Number(row.success_count || 0);
    const failures = Number(row.failure_count || 0);
    const occurrences = successes + failures || 1;
    const successRate = successes / occurrences;
    let fix = row.fix_description;
    try { fix = JSON.parse(row.fix_description); } catch { /* plain string fix */ }
    return {
      pattern: row.symptoms || row.issue_type,
      fix,
      occurrences,
      successes,
      failures,
      successRate,
      deprecated: !!fix?.deprecated || (successRate < 0.3 && occurrences > 3),
    };
  } catch { return null; }
}

/**
 * Write one repair attempt to `repair_history` (mig 030). `success` stays 0 until
 * the error is seen to have stopped; `verified` says whether that was settled.
 * Returns the row id, or null.
 */
export function recordRepairAttempt(db, { pattern, signature = null, executor, method, result, verified = false } = {}) {
  if (!db || !tableExists(db, "repair_history")) return null;
  const id = `ra_${crypto.randomBytes(8).toString("hex")}`;
  const changed = result?.success === true;
  try {
    db.prepare(`
      INSERT INTO repair_history (id, issue_type, symptoms, diagnosis, repair_option_used, fix_applied, success, verified, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id, "repair_attempt", JSON.stringify([String(pattern || "").slice(0, 500)]),
      JSON.stringify({ signature, method, changedSomething: changed, reason: result?.reason ?? null }),
      executor || "none", JSON.stringify(result ?? null).slice(0, 1000),
      changed && verified ? 1 : 0,
      // Nothing changed is an answer in itself: there is nothing to wait for.
      changed && !verified ? 0 : 1,
      new Date().toISOString(),
    );
    return id;
  } catch { return null; }
}

/** Settle an attempt once the error came back (false) or stayed away (true). */
export function settleRepairAttempt(db, id, worked, tookMs = null) {
  if (!db || !id) return false;
  try {
    return db.prepare("UPDATE repair_history SET success = ?, verified = 1, repair_time_ms = ? WHERE id = ?").run(worked ? 1 : 0, tookMs, id).changes === 1;
  } catch { return false; }
}
