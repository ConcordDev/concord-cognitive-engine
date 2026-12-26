// server/lib/council-engine.js
//
// Concordia Phase 16 — council engine.
//
// Surface:
//   - openSession(db, realmId, seasonId, year) — idempotent on
//     (realm, season, year); inserts council_sessions row.
//   - closeSession(db, sessionId) — close + tally pending petitions.
//   - submitPetition(db, sessionId, petitioner, topic, body)
//   - petitionRealm(db, realmId, petitioner, topic, body, seasonId, year) —
//     goes to the realm's open session, or waits for the next one.
//   - openSessionsWithBusiness(db, seasonId, year) — opens a session only
//     where a petition or agenda item is waiting.
//   - listPetitions(db, sessionId)
//   - castVote(db, petitionId, memberId, vote) — idempotent on
//     (petition, member); ON CONFLICT UPDATE.
//   - tallyVotes(db, petitionId) → { aye, nay, abstain, resolution }
//   - playerLobby(db, sessionId, userId, memberNpcId, opinionDelta) —
//     gated by getOpinion(member, player) ≥ 0. Records opinion event
//     via npc-opinions.recordOpinionEvent.
//   - listOpenSessions(db, realmId?)

import crypto from "node:crypto";
import { recordOpinionEvent, getOpinion } from "./npc-opinions.js";
import { applyPetitionEffect } from "./council-petition-effects.js";
import logger from "../logger.js";

function makeSessionId(realmId, seasonId, year) {
  const h = crypto.createHash("sha1").update(`${realmId}:${seasonId}:${year}`).digest("hex");
  return `cs_${h.slice(0, 16)}`;
}
function makePetitionId() {
  return `cp_${crypto.randomUUID().slice(0, 16)}`;
}

export function openSession(db, realmId, seasonId, year = 1) {
  if (!db || !realmId || !Number.isFinite(seasonId)) return { ok: false, reason: "missing_inputs" };
  const id = makeSessionId(realmId, seasonId, year);
  try {
    db.prepare(`
      INSERT INTO council_sessions (id, realm_id, season_id, year, status)
      VALUES (?, ?, ?, ?, 'open')
      ON CONFLICT(realm_id, season_id, year) DO UPDATE SET status = 'open'
    `).run(id, realmId, seasonId, year);
    return { ok: true, action: "opened", sessionId: id };
  } catch (err) {
    try { logger.warn?.("council_open_failed", { error: err?.message }); } catch { /* noop */ }
    return { ok: false, reason: "insert_failed" };
  }
}

export function closeSession(db, sessionId) {
  if (!db || !sessionId) return { ok: false, reason: "missing_inputs" };
  const petitions = listPetitions(db, sessionId);
  let approved = 0, rejected = 0, tabled = 0;
  const setResolution = db.prepare(`UPDATE council_petitions SET resolution = ? WHERE id = ?`);
  for (const p of petitions) {
    if (p.resolution) continue;  // already resolved
    const tally = tallyVotes(db, p.id);
    const resolution = tally.resolution;
    setResolution.run(resolution, p.id);
    if (resolution === "approved") {
      approved++;
      // Give the verdict teeth (never for rejected/tabled). Best-effort:
      // a petition whose topic has no mapped effect, or whose effect
      // application fails, must not block the rest of the close pass.
      try { applyPetitionEffect(db, { ...p, resolution }); } catch (err) {
        try { logger.warn?.("petition_effect_failed", { petitionId: p.id, error: err?.message }); } catch { /* noop */ }
      }
    }
    else if (resolution === "rejected") rejected++;
    else tabled++;
  }
  db.prepare(`UPDATE council_sessions SET status = 'closed', closed_at = unixepoch() WHERE id = ?`).run(sessionId);
  return { ok: true, action: "closed", approved, rejected, tabled };
}

export function submitPetition(db, sessionId, petitioner, topic, body = null) {
  if (!db || !sessionId || !petitioner?.kind || !petitioner?.id || !topic) return { ok: false, reason: "missing_inputs" };
  if (!["player", "npc"].includes(petitioner.kind)) return { ok: false, reason: "bad_petitioner_kind" };
  const session = db.prepare(`SELECT status FROM council_sessions WHERE id = ?`).get(sessionId);
  if (!session) return { ok: false, reason: "session_not_found" };
  if (session.status !== "open") return { ok: false, reason: "session_not_open" };
  return insertPetition(db, sessionId, petitioner, topic, body);
}

function insertPetition(db, sessionId, petitioner, topic, body) {
  const id = makePetitionId();
  try {
    db.prepare(`
      INSERT INTO council_petitions (id, session_id, petitioner_kind, petitioner_id, topic, body)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(id, sessionId, petitioner.kind, petitioner.id, topic, body);
    return { ok: true, action: "submitted", petitionId: id };
  } catch (err) {
    return { ok: false, reason: "insert_failed", error: err?.message };
  }
}

/**
 * Ask a realm's council for something without needing a session to be open.
 * With one open, the petition joins it. Otherwise it waits on a 'scheduled'
 * session, which openSessionsWithBusiness opens.
 */
export function petitionRealm(db, realmId, petitioner, topic, body, seasonId, year = 1) {
  if (!db || !realmId || !petitioner?.id || !topic || !Number.isFinite(seasonId)) return { ok: false, reason: "missing_inputs" };
  if (!["player", "npc"].includes(petitioner.kind)) return { ok: false, reason: "bad_petitioner_kind" };
  if (!db.prepare(`SELECT 1 FROM realms WHERE id = ?`).get(realmId)) return { ok: false, reason: "realm_not_found" };
  // Not one left over from a past season: that is about to close.
  const open = listOpenSessions(db, realmId).find((x) => x.season_id === seasonId && x.year === year);
  if (open) return { ...insertPetition(db, open.id, petitioner, topic, body), sessionId: open.id, waiting: false };
  const { id } = db.prepare(`
    INSERT INTO council_sessions (id, realm_id, season_id, year, status)
    VALUES (?, ?, ?, ?, 'scheduled')
    ON CONFLICT(realm_id, season_id, year) DO UPDATE SET status = 'scheduled', closed_at = NULL
    RETURNING id
  `).get(makeSessionId(realmId, seasonId, year), realmId, seasonId, year);
  return { ...insertPetition(db, id, petitioner, topic, body), sessionId: id, waiting: true };
}

/** Open this season's session for each realm with something waiting. */
export function openSessionsWithBusiness(db, seasonId, year = 1) {
  const waiting = db.prepare(`
    SELECT s.id, s.realm_id, s.agenda_json FROM council_sessions s
     WHERE s.status = 'scheduled'
       AND (COALESCE(s.agenda_json, '') NOT IN ('', '[]', '{}', 'null')
            OR EXISTS (SELECT 1 FROM council_petitions p WHERE p.session_id = s.id AND p.resolution IS NULL))
  `).all();
  const move = db.prepare(`UPDATE council_petitions SET session_id = ? WHERE session_id = ? AND resolution IS NULL`);
  const carry = db.prepare(`UPDATE council_sessions SET agenda_json = COALESCE(agenda_json, ?) WHERE id = ?`);
  let opened = 0;
  for (const s of waiting) {
    const r = openSession(db, s.realm_id, seasonId, year);
    if (!r.ok) continue;
    opened++;
    // Waiting since an earlier season: its business moves to this one.
    if (r.sessionId !== s.id) { move.run(r.sessionId, s.id); carry.run(s.agenda_json, r.sessionId); }
  }
  return opened;
}

export function listPetitions(db, sessionId) {
  if (!db || !sessionId) return [];
  try {
    return db.prepare(`
      SELECT id, session_id, petitioner_kind, petitioner_id, topic, body, submitted_at, resolution
      FROM council_petitions WHERE session_id = ? ORDER BY submitted_at ASC
    `).all(sessionId);
  } catch { return []; }
}

export function castVote(db, petitionId, memberId, vote) {
  if (!db || !petitionId || !memberId || !vote) return { ok: false, reason: "missing_inputs" };
  if (!["aye", "nay", "abstain"].includes(vote)) return { ok: false, reason: "bad_vote" };
  try {
    db.prepare(`
      INSERT INTO council_votes (petition_id, member_id, vote)
      VALUES (?, ?, ?)
      ON CONFLICT(petition_id, member_id) DO UPDATE
        SET vote = excluded.vote, cast_at = unixepoch()
    `).run(petitionId, memberId, vote);
    return { ok: true, action: "voted", vote };
  } catch (err) {
    return { ok: false, reason: "insert_failed", error: err?.message };
  }
}

export function tallyVotes(db, petitionId) {
  if (!db || !petitionId) return { aye: 0, nay: 0, abstain: 0, resolution: "tabled" };
  try {
    const rows = db.prepare(`
      SELECT vote, COUNT(*) AS n FROM council_votes WHERE petition_id = ? GROUP BY vote
    `).all(petitionId);
    const counts = { aye: 0, nay: 0, abstain: 0 };
    for (const r of rows) counts[r.vote] = r.n;
    let resolution;
    if (counts.aye === 0 && counts.nay === 0) resolution = "tabled";
    else if (counts.aye > counts.nay) resolution = "approved";
    else if (counts.nay > counts.aye) resolution = "rejected";
    else resolution = "tabled";  // tie
    return { ...counts, resolution };
  } catch { return { aye: 0, nay: 0, abstain: 0, resolution: "tabled" }; }
}

/**
 * Player lobby — bump an opinion delta on a council member. Gated by
 * the member's current opinion of the player ≥ 0. Returns the
 * resulting opinion event.
 */
export function playerLobby(db, sessionId, userId, memberNpcId, opinionDelta = 5) {
  if (!db || !sessionId || !userId || !memberNpcId) return { ok: false, reason: "missing_inputs" };
  if (!Number.isFinite(opinionDelta) || opinionDelta === 0) return { ok: false, reason: "no_delta" };
  const op = getOpinion(db, memberNpcId, "player", userId);
  const baseScore = op?.score ?? 0;
  if (baseScore < 0) return { ok: false, reason: "member_hostile", opinion: baseScore };
  const session = db.prepare(`SELECT status FROM council_sessions WHERE id = ?`).get(sessionId);
  if (!session || session.status !== "open") return { ok: false, reason: "session_not_open" };
  // Cap the per-lobby delta so the player can't trivially flip a council.
  const capped = Math.max(-10, Math.min(10, Math.round(opinionDelta)));
  const r = recordOpinionEvent(db,
    { npcId: memberNpcId, targetKind: "player", targetId: userId },
    capped, "lobbied at council session");
  return { ok: true, action: "lobbied", delta: capped, opinion_after: r.score };
}

export function listOpenSessions(db, realmId = null) {
  if (!db) return [];
  try {
    const stmt = realmId
      ? db.prepare(`SELECT id, realm_id, season_id, year, status, opened_at FROM council_sessions WHERE realm_id = ? AND status = 'open' ORDER BY opened_at DESC`)
      : db.prepare(`SELECT id, realm_id, season_id, year, status, opened_at FROM council_sessions WHERE status = 'open' ORDER BY opened_at DESC`);
    return realmId ? stmt.all(realmId) : stmt.all();
  } catch { return []; }
}

export const COUNCIL_CONSTANTS = Object.freeze({
  // exposed for tests
});
