// Undo journal for reversible tool actions.
//
// When a reversible action runs, it registers how to reverse itself:
// a descriptor { domain, action, params } naming the lens action that
// undoes it, with the exact parameters. The journal stores that
// descriptor beside the actor and the action that ran. Undoing claims
// the entry once, then executes the reversal through the same gated
// dispatch as any other call — the reversal's own risk is re-checked,
// and a reversal that itself needs a person confirmation does not run
// on the journal's say-so.
//
// An action that registers no reversal still gets a journal entry with
// reversal null, so the list is honest about what cannot be undone
// from here. Entries expire; an expired entry is refused, not run.

import crypto from "node:crypto";

export const UNDO_JOURNAL_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const REVERSAL_MAX_BYTES = 16384;
const CONTROL_KEYS = new Set(["approval", "approval_token", "approvalToken", "approvedBy", "actor", "__actor"]);

const ensured = new WeakSet();

export function ensureUndoSchema(db) {
  if (!db || ensured.has(db)) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS tool_undo_journal (
      id TEXT PRIMARY KEY,
      actor_id TEXT NOT NULL,
      tool TEXT NOT NULL,
      label TEXT,
      session_id TEXT,
      approval_json TEXT,
      reversal_json TEXT,
      status TEXT NOT NULL DEFAULT 'available',
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      expires_at INTEGER NOT NULL,
      undone_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_tool_undo_actor
      ON tool_undo_journal (actor_id, created_at DESC);
  `);
  const columns = db.prepare("PRAGMA table_info(tool_undo_journal)").all();
  if (!columns.some((column) => column.name === "session_id")) {
    db.exec("ALTER TABLE tool_undo_journal ADD COLUMN session_id TEXT");
  }
  if (!columns.some((column) => column.name === "approval_json")) {
    db.exec("ALTER TABLE tool_undo_journal ADD COLUMN approval_json TEXT");
  }
  ensured.add(db);
}

export function forgetUndoSchema(db) {
  if (db) ensured.delete(db);
}

/**
 * Validate and clean a reversal descriptor from a handler result.
 * Returns { domain, action, params } or null when the descriptor is
 * not usable. Confirmation-shaped keys never ride along in params.
 */
export function cleanReversal(reversal) {
  if (!reversal || typeof reversal !== "object" || Array.isArray(reversal)) return null;
  const domain = String(reversal.domain || "").trim();
  const action = String(reversal.action || "").trim();
  if (!domain || !action || /[\s]/.test(domain) || /[\s]/.test(action)) return null;
  const rawParams = reversal.params && typeof reversal.params === "object" && !Array.isArray(reversal.params)
    ? reversal.params : {};
  const params = {};
  for (const [k, v] of Object.entries(rawParams)) {
    if (CONTROL_KEYS.has(k)) continue;
    if (/token|secret|password|api[_-]?key/i.test(k)) continue;
    params[k] = v;
  }
  const clean = { domain, action, params };
  try {
    if (Buffer.byteLength(JSON.stringify(clean)) > REVERSAL_MAX_BYTES) return null;
  } catch {
    return null;
  }
  return clean;
}

/**
 * Record one reversible action. `reversal` may be null (recorded as
 * not undoable from here). Returns the entry id, or null when there is
 * no database to record in.
 */
export function registerUndo(db, { actorId, tool, label = null, sessionId = null, approval = null, reversal = null, ttlMs = UNDO_JOURNAL_TTL_MS, now } = {}) {
  if (!db || !actorId || !tool) return null;
  const clean = cleanReversal(reversal);
  let approvalJson = null;
  try {
    if (approval && typeof approval === "object" && !Array.isArray(approval)) {
      const encoded = JSON.stringify(approval);
      if (Buffer.byteLength(encoded) <= REVERSAL_MAX_BYTES) approvalJson = encoded;
    }
  } catch {
    approvalJson = null;
  }
  const t = typeof now === "number" && Number.isFinite(now) ? now : Date.now();
  const id = `undo_${crypto.randomBytes(12).toString("hex")}`;
  try {
    ensureUndoSchema(db);
    db.prepare(`
      INSERT INTO tool_undo_journal (id, actor_id, tool, label, session_id, approval_json, reversal_json, status, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'available', ?, ?)
    `).run(
      id, String(actorId), String(tool),
      label ? String(label).slice(0, 200) : null,
      sessionId ? String(sessionId).slice(0, 256) : null,
      approvalJson,
      clean ? JSON.stringify(clean) : null,
      Math.floor(t / 1000),
      Math.floor((t + Math.min(Math.max(Number(ttlMs) || UNDO_JOURNAL_TTL_MS, 1000), UNDO_JOURNAL_TTL_MS)) / 1000),
    );
  } catch {
    return null;
  }
  return id;
}

function rowToEntry(row, nowSec) {
  let reversal = null;
  try { reversal = row.reversal_json ? JSON.parse(row.reversal_json) : null; } catch { reversal = null; }
  let approval = null;
  try { approval = row.approval_json ? JSON.parse(row.approval_json) : null; } catch { approval = null; }
  return {
    id: row.id,
    actorId: row.actor_id,
    tool: row.tool,
    label: row.label,
    sessionId: row.session_id || null,
    approval,
    reversal,
    undoable: !!reversal && row.status === "available" && row.expires_at > nowSec,
    // undoing/uncertain: a reversal may already have landed; it is
    // never offered again, so it cannot be applied twice.
    uncertain: row.status === "undoing" || row.status === "uncertain",
    status: row.status,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    undoneAt: row.undone_at,
  };
}

/** One actor-owned journal entry. Returns null when it does not belong to them. */
export function getUndoEntry(db, actorId, id) {
  if (!db || !actorId || !id) return null;
  const nowSec = Math.floor(Date.now() / 1000);
  try {
    ensureUndoSchema(db);
    const row = db.prepare("SELECT * FROM tool_undo_journal WHERE id = ? AND actor_id = ?")
      .get(String(id), String(actorId));
    return row ? rowToEntry(row, nowSec) : null;
  } catch {
    return null;
  }
}

/** The actor's journal entries, newest first. */
export function listUndo(db, actorId, { limit = 50, now } = {}) {
  if (!db || !actorId) return [];
  const nowSec = Math.floor((typeof now === "number" && Number.isFinite(now) ? now : Date.now()) / 1000);
  try {
    ensureUndoSchema(db);
    const rows = db.prepare(
      "SELECT * FROM tool_undo_journal WHERE actor_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?",
    ).all(String(actorId), Math.max(1, Math.min(200, Number(limit) || 50)));
    return rows.map((r) => rowToEntry(r, nowSec));
  } catch {
    return [];
  }
}

/**
 * Claim one entry for undoing. Only the owning actor, only while
 * available and unexpired, and only once: the claim flips the status
 * before the reversal runs, so a second attempt finds it gone. A
 * failed reversal releases the claim back to available.
 * @returns {{ ok: true, entry: object } | { ok: false, reason: string }}
 */
export function claimUndo(db, { id, actorId, now } = {}) {
  if (!db || !id || !actorId) return { ok: false, reason: "not_found" };
  const nowSec = Math.floor((typeof now === "number" && Number.isFinite(now) ? now : Date.now()) / 1000);
  try {
    ensureUndoSchema(db);
    const row = db.prepare("SELECT * FROM tool_undo_journal WHERE id = ? AND actor_id = ?")
      .get(String(id), String(actorId));
    if (!row) return { ok: false, reason: "not_found" };
    if (row.status === "undoing" || row.status === "uncertain") {
      // A reversal is in flight, or landed unverified, or its process
      // died mid-reversal: whether it took effect is unknown, and a
      // retry could apply it twice. Refused as uncertain, honestly.
      return { ok: false, reason: "undo_uncertain" };
    }
    if (row.status !== "available") return { ok: false, reason: "already_undone" };
    if (row.expires_at <= nowSec) return { ok: false, reason: "expired" };
    if (!row.reversal_json) return { ok: false, reason: "no_reversal_registered" };
    const claimed = db.prepare(
      "UPDATE tool_undo_journal SET status = 'undoing' WHERE id = ? AND status = 'available'",
    ).run(String(id));
    if (claimed.changes !== 1) return { ok: false, reason: "already_undone" };
    return { ok: true, entry: rowToEntry(row, nowSec) };
  } catch {
    return { ok: false, reason: "journal_unavailable" };
  }
}

/** Settle a claimed entry: undone, back to available, or uncertain. */
export function finishUndo(db, id, { undone, state, now } = {}) {
  if (!db || !id) return false;
  const settled = state || (undone ? "undone" : "available");
  if (!["undone", "available", "uncertain"].includes(settled)) return false;
  const nowSec = Math.floor((typeof now === "number" && Number.isFinite(now) ? now : Date.now()) / 1000);
  try {
    ensureUndoSchema(db);
    const r = settled === "undone"
      ? db.prepare("UPDATE tool_undo_journal SET status = 'undone', undone_at = ? WHERE id = ? AND status = 'undoing'")
        .run(nowSec, String(id))
      : db.prepare("UPDATE tool_undo_journal SET status = ? WHERE id = ? AND status = 'undoing'")
        .run(settled, String(id));
    return r.changes === 1;
  } catch {
    return false;
  }
}

/**
 * Undo one entry through an injected executor. The executor receives
 * the reversal descriptor and returns a tool result; it is the gated
 * dispatch, so the reversal's risk and scopes are checked there.
 */
export async function undoEntry(db, { id, actorId, execute, now } = {}) {
  const claim = claimUndo(db, { id, actorId, now });
  if (!claim.ok) return { ok: false, reason: claim.reason, outcome: "failed" };
  let result;
  try {
    result = await execute(claim.entry.reversal);
  } catch (e) {
    // A throw may come after the reversal landed: uncertain, and the
    // entry is not released for a duplicate retry.
    finishUndo(db, id, { state: "uncertain", now });
    return { ok: false, id, reason: "reversal_threw", error: String(e?.message || e), outcome: "unverified", status: "uncertain" };
  }
  const outcome = result && typeof result === "object" ? result.outcome : null;
  if (outcome === "done") {
    // Only a verified reversal marks the entry undone.
    finishUndo(db, id, { state: "undone", now });
    return { ok: true, id, tool: claim.entry.tool, result, outcome: "done", status: "undone" };
  }
  if (outcome === "ask" || outcome === "failed"
    || (result && typeof result === "object" && (result.ok === false || result.error))) {
    // Nothing ran (ask) or the reversal reported its own failure:
    // release the claim so the person can decide again.
    finishUndo(db, id, { state: "available", now });
    return {
      ok: false, id, reason: result?.reason || "reversal_failed",
      error: result?.error || null, result, outcome: outcome || "failed", status: "available",
    };
  }
  // Ran but unverified (or started): it may have landed, so the entry
  // is uncertain — not undone, and not retryable into a duplicate.
  finishUndo(db, id, { state: "uncertain", now });
  return {
    ok: false, id, reason: "reversal_unverified", result,
    outcome: outcome || "unverified", status: "uncertain",
  };
}
