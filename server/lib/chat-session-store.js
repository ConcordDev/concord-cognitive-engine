// server/lib/chat-session-store.js
//
// SQLite-backed persistence for chat sessions + messages. Sits next to
// STATE.sessions (in-memory) — STATE.sessions stays the hot read path
// for the chat handler; this module persists the same data so a server
// restart doesn't wipe multi-turn context.
//
// All functions are best-effort: if `db` is missing or a query fails,
// they log and return without throwing. The chat path MUST NEVER fail
// because persistence failed.
//
// Wire-up in server.js chat respond macro:
//   - At the end of chat.respond, call `persistChatTurn(db, sessionId, ...)`
//     with the user msg + assistant msg.
//   - Before reading STATE.sessions.get(sessionId), call
//     `hydrateSession(db, STATE, sessionId, ownerId)` which fills the
//     in-memory map from the last N persisted messages if absent.
//
// Schema lives in migrations/193_chat_sessions.js.

import logger from "../logger.js";
import { stripGovernanceLeak } from "./chat-governance-leak.js";
import { recentDuplicateUserRow, assistantFollowsUserInDb } from "./chat/turn-pipeline.js";

// Override via CONCORD_CHAT_HYDRATE_LIMIT env var. Default 200 — large
// enough that a power user with weeks of history rehydrates the full
// recent context. The brain itself only sees the last 20 messages
// (buildConsciousPrompt slice), so the cost of hydrating more is just
// the read query, not prompt-token cost.
const HYDRATE_LIMIT = Number(process.env.CONCORD_CHAT_HYDRATE_LIMIT) || 200;
const TITLE_MAX_LEN = 80;

function _now() { return Date.now(); }

function _serialiseMeta(meta) {
  if (!meta) return null;
  try {
    // Strip any heavy/unserialisable fields. toolCalls + computed +
    // dtuRefs + sources are the only fields the surface re-renders
    // from; everything else is router/log debris.
    const slim = {
      llmUsed: meta.llmUsed,
      code: meta.code,
      mode: meta.mode,
      toolCalls: meta.toolCalls,
      toolCallCount: meta.toolCallCount,
      computed: meta.computed,
      dtuRefs: meta.dtuRefs,
      sources: meta.sources,
      webAugmented: meta.webAugmented,
      agentRoute: meta.agentRoute,
      replyRecord: meta.replyRecord, // how the reply was made (lib/chat/reply-record.js)
      brain: meta.brain, // "light" or "conscious" (lib/chat/light-brain.js)
    };
    // Playable/viewable results (studio song, iTunes preview, image, 3D model).
    // A song is ~7 KB. A TRELLIS mesh is the GLB in the media store plus a
    // short URL record (see lib/chat/artifact-media.js). Anything still over
    // 60 KB of JSON — inline positions, a data URL — is left out of the row.
    if (Array.isArray(meta.artifacts) && meta.artifacts.length) {
      const keep = meta.artifacts.slice(0, 4).filter((a) => a && typeof a === "object" && JSON.stringify(a).length < 60000);
      if (keep.length) slim.artifacts = keep;
    }
    return JSON.stringify(slim);
  } catch {
    return null;
  }
}

function _parseMeta(metaJson) {
  if (!metaJson) return null;
  try { return JSON.parse(metaJson); } catch { return null; }
}

/**
 * Ensure a chat_sessions row exists; bump updated_at + msg_count when
 * persisting a new turn. Idempotent — uses INSERT OR IGNORE then UPDATE.
 */
export function upsertSession(db, sessionId, { ownerId = null, title = null, lastLens = null } = {}) {
  if (!db || !sessionId) return;
  try {
    const now = _now();
    db.prepare(`
      INSERT OR IGNORE INTO chat_sessions
        (session_id, owner_id, title, last_lens, created_at, updated_at, msg_count)
      VALUES (?, ?, ?, ?, ?, ?, 0)
    `).run(sessionId, ownerId, title, lastLens, now, now);
    if (lastLens) {
      db.prepare(`UPDATE chat_sessions SET last_lens = ?, updated_at = ? WHERE session_id = ?`)
        .run(lastLens, now, sessionId);
    }
  } catch (err) {
    logger.debug?.("chat-session-store", "upsertSession_failed", { sessionId, error: err?.message });
  }
}

/**
 * Persist a single turn (user msg + assistant msg are two calls).
 * Bumps the session's updated_at + msg_count.
 */
export function persistChatMessage(db, sessionId, { role, content, ts = _now(), meta = null } = {}) {
  if (!db || !sessionId || !role || content == null) return;
  try {
    db.prepare(`
      INSERT INTO chat_messages (session_id, role, content, ts, meta_json)
      VALUES (?, ?, ?, ?, ?)
    `).run(sessionId, role, String(content).slice(0, 65535), ts, _serialiseMeta(meta));
    db.prepare(`
      UPDATE chat_sessions
      SET updated_at = ?, msg_count = msg_count + 1
      WHERE session_id = ?
    `).run(ts, sessionId);
  } catch (err) {
    logger.debug?.("chat-session-store", "persistChatMessage_failed", { sessionId, error: err?.message });
  }
}

/**
 * Convenience: persist a complete user→assistant turn in a single tx,
 * also auto-titling the session from the first user message.
 */
export function persistChatTurn(db, sessionId, { ownerId, lastLens, userMsg, assistantMsg } = {}) {
  if (!db || !sessionId) return;
  try {
    const now = _now();
    upsertSession(db, sessionId, { ownerId, lastLens });

    // Auto-title from the first user message if title is still null.
    try {
      const cur = db.prepare(`SELECT title, msg_count FROM chat_sessions WHERE session_id = ?`).get(sessionId);
      if (cur && (!cur.title || cur.msg_count === 0) && userMsg?.content) {
        const seed = String(userMsg.content).replace(/\s+/g, " ").trim().slice(0, TITLE_MAX_LEN);
        if (seed) {
          db.prepare(`UPDATE chat_sessions SET title = ? WHERE session_id = ? AND (title IS NULL OR title = '')`)
            .run(seed, sessionId);
        }
      }
    } catch { /* non-fatal */ }

    // A stream+fallback double-hit (or raced retry) must not insert the same
    // user row twice. Match the latest *user* row (an assistant may sit on
    // top). If that user already has a following assistant, the full turn
    // is done — skip both inserts. If only the user landed, write assistant.
    let skipUser = false;
    if (userMsg?.content != null) {
      const priorUser = recentDuplicateUserRow(db, sessionId, userMsg.content, { now });
      if (priorUser) {
        skipUser = true;
        if (assistantFollowsUserInDb(db, sessionId, priorUser.id)) {
          return;
        }
      }
    }
    if (userMsg && !skipUser) persistChatMessage(db, sessionId, { ...userMsg, ts: userMsg.ts || now });
    if (assistantMsg) {
      const _assistantContent = assistantMsg.content == null
        ? assistantMsg.content
        : stripGovernanceLeak(assistantMsg.content, { userText: userMsg?.content || "" });
      persistChatMessage(db, sessionId, {
        ...assistantMsg,
        content: _assistantContent,
        ts: assistantMsg.ts || (now + 1),
      });
    }
  } catch (err) {
    logger.debug?.("chat-session-store", "persistChatTurn_failed", { sessionId, error: err?.message });
  }
}

/**
 * If STATE.sessions doesn't have this sessionId yet, fill it from the
 * persisted store. Returns true if hydration actually fetched rows.
 *
 * Called at the top of chat.respond, BEFORE the STATE.sessions.has check.
 * This is what makes "open chat next morning, send a follow-up to
 * yesterday's conversation, brain still has context" actually work.
 */
export function hydrateSession(db, STATE, sessionId, { ownerId = null } = {}) {
  if (!db || !STATE || !sessionId) return false;
  if (STATE.sessions?.has?.(sessionId)) return false;
  try {
    const sess = db.prepare(`SELECT owner_id, last_lens, created_at FROM chat_sessions WHERE session_id = ?`)
      .get(sessionId);
    if (!sess) return false;
    // Newest N messages, returned in chronological order. (Selecting
    // ORDER BY ts ASC LIMIT N loaded the OLDEST N, so a long session came
    // back without its most recent turns.)
    const rows = db.prepare(`
      SELECT role, content, ts, meta_json
      FROM chat_messages
      WHERE session_id = ?
      ORDER BY ts DESC, id DESC
      LIMIT ?
    `).all(sessionId, HYDRATE_LIMIT).reverse();
    if (!rows || rows.length === 0) {
      // Session row exists but no messages — still seed the in-mem
      // entry so the chat handler doesn't recreate it with a wrong owner.
      STATE.sessions.set(sessionId, {
        ownerId: sess.owner_id || ownerId,
        participantIds: sess.owner_id ? new Set([sess.owner_id]) : new Set(),
        createdAt: new Date(sess.created_at).toISOString(),
        messages: [],
        currentLens: sess.last_lens || null,
        lensHistory: sess.last_lens ? [{ lens: sess.last_lens, enteredAt: new Date(sess.created_at).toISOString() }] : [],
        crossDomainContext: {},
      });
      return false;
    }
    let _hydrateUser = "";
    STATE.sessions.set(sessionId, {
      ownerId: sess.owner_id || ownerId,
      participantIds: sess.owner_id ? new Set([sess.owner_id]) : new Set(),
      createdAt: new Date(sess.created_at).toISOString(),
      messages: rows.map(r => {
        let content = r.content;
        if (r.role === "assistant") content = stripGovernanceLeak(content, { userText: _hydrateUser });
        else if (r.role === "user") _hydrateUser = String(r.content || "");
        return {
          role: r.role,
          content,
          ts: new Date(r.ts).toISOString(),
          meta: _parseMeta(r.meta_json) || undefined,
        };
      }),
      currentLens: sess.last_lens || null,
      lensHistory: sess.last_lens ? [{ lens: sess.last_lens, enteredAt: new Date(sess.created_at).toISOString() }] : [],
      crossDomainContext: {},
    });
    return true;
  } catch (err) {
    logger.debug?.("chat-session-store", "hydrateSession_failed", { sessionId, error: err?.message });
    return false;
  }
}

/**
 * List recent sessions for a user (sidebar payload).
 */
export function listRecentSessions(db, ownerId, { limit = 50 } = {}) {
  if (!db || !ownerId) return [];
  try {
    return db.prepare(`
      SELECT session_id AS id, title, last_lens AS lens, created_at, updated_at, msg_count
      FROM chat_sessions
      WHERE owner_id = ?
      ORDER BY updated_at DESC
      LIMIT ?
    `).all(ownerId, Math.min(200, limit));
  } catch (err) {
    logger.debug?.("chat-session-store", "listRecentSessions_failed", { ownerId, error: err?.message });
    return [];
  }
}

export const CHAT_SESSION_STORE_DEFAULTS = Object.freeze({
  HYDRATE_LIMIT,
  TITLE_MAX_LEN,
});

/**
 * Delete one persisted chat session and its messages, owner-scoped.
 * Chat's "delete conversation" used to remove only the browser copy, so the
 * session came back from /api/chat/sessions on the next load or device.
 * @returns {{ok:true, deleted:number} | {ok:false, error:"not_found"|"forbidden"|string}}
 */
export function deleteChatSession(db, sessionId, ownerId) {
  if (!db || !sessionId || !ownerId) return { ok: false, error: "bad_request" };
  try {
    const row = db.prepare(`SELECT owner_id FROM chat_sessions WHERE session_id = ?`).get(sessionId);
    if (!row) return { ok: false, error: "not_found" };
    if (row.owner_id && row.owner_id !== ownerId) return { ok: false, error: "forbidden" };
    let deleted = 0;
    db.transaction(() => {
      deleted = db.prepare(`DELETE FROM chat_messages WHERE session_id = ?`).run(sessionId).changes;
      db.prepare(`DELETE FROM chat_sessions WHERE session_id = ?`).run(sessionId);
    })();
    return { ok: true, deleted };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
}

/**
 * Rename one of the owner's sessions. The title is trimmed and capped; an
 * empty title is refused rather than silently kept.
 * @returns {{ok:true, title:string} | {ok:false, error:"not_found"|"forbidden"|"invalid_title"|string}}
 */
export function renameChatSession(db, sessionId, ownerId, title) {
  if (!db || !sessionId || !ownerId) return { ok: false, error: "bad_request" };
  const t = String(title ?? "").replace(/\s+/g, " ").trim().slice(0, TITLE_MAX_LEN);
  if (!t) return { ok: false, error: "invalid_title" };
  try {
    const row = db.prepare(`SELECT owner_id FROM chat_sessions WHERE session_id = ?`).get(sessionId);
    if (!row) return { ok: false, error: "not_found" };
    if (!row.owner_id || row.owner_id !== ownerId) return { ok: false, error: "forbidden" };
    db.prepare(`UPDATE chat_sessions SET title = ? WHERE session_id = ?`).run(t, sessionId);
    return { ok: true, title: t };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
}

/**
 * "Branch from here": a new session holding a copy of the owner's thread up
 * to and including one message (by its row id), in one transaction. The
 * history comes from the server's own rows, never from the client, so the
 * branch carries exactly what was said; hydrateSession then gives the model
 * that history on the branch's next turn.
 * @returns {{ok:true, sessionId:string, title:string, copied:number} | {ok:false, error:string}}
 */
export function forkChatSession(db, { sessionId, ownerId, uptoId, newSessionId }) {
  if (!db || !sessionId || !ownerId || !newSessionId) return { ok: false, error: "bad_request" };
  const upto = Number(uptoId);
  if (!Number.isInteger(upto) || upto <= 0) return { ok: false, error: "invalid_message" };
  try {
    const src = db.prepare(`SELECT owner_id, title, last_lens FROM chat_sessions WHERE session_id = ?`).get(sessionId);
    if (!src) return { ok: false, error: "not_found" };
    if (!src.owner_id || src.owner_id !== ownerId) return { ok: false, error: "forbidden" };
    const at = db.prepare(`SELECT id FROM chat_messages WHERE session_id = ? AND id = ?`).get(sessionId, upto);
    if (!at) return { ok: false, error: "message_not_in_session" };
    if (db.prepare(`SELECT 1 FROM chat_sessions WHERE session_id = ?`).get(newSessionId)) return { ok: false, error: "session_exists" };
    const rows = db.prepare(`SELECT role, content, ts, meta_json FROM chat_messages WHERE session_id = ? AND id <= ? ORDER BY id ASC`).all(sessionId, upto);
    const title = `↳ ${src.title || "Conversation"}`.slice(0, TITLE_MAX_LEN);
    const now = _now();
    db.transaction(() => {
      db.prepare(`INSERT INTO chat_sessions (session_id, owner_id, title, last_lens, created_at, updated_at, msg_count) VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(newSessionId, ownerId, title, src.last_lens || null, now, now, rows.length);
      const ins = db.prepare(`INSERT INTO chat_messages (session_id, role, content, ts, meta_json) VALUES (?, ?, ?, ?, ?)`);
      for (const r of rows) ins.run(newSessionId, r.role, r.content, r.ts, r.meta_json);
    })();
    return { ok: true, sessionId: newSessionId, title, copied: rows.length };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
}
