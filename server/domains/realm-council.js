// server/domains/realm-council.js
//
// Concordia Phase 16 — realm council macros. (Distinct from the
// existing server/domains/council.js which scores Council Brain
// proposals; this surface is per-realm seasonal council sessions for
// the player-experience layer.)
//
// Macros (all under domain "realm_council"):
//   open_session / close_session / submit_petition / list_petitions /
//   cast_vote / tally / lobby / open_sessions
//
// Town Square (wild sweep F5) hardened this surface: opening and
// closing a session is an operator act (the council cycle does it
// internally through the engine, never through these macros), a vote
// is cast as the signed-in person and nobody else, and petition
// lists are projected so another person's id never leaves the server.
// Petition and vote are ask-first for an agent (lib/ask-first.js).

import {
  openSession,
  closeSession,
  tallyVotes,
  playerLobby,
  listOpenSessions,
} from "../lib/council-engine.js";
import { projectPetition, townPetition, townVote, ensureTownSchema } from "../lib/town-square.js";
import { randomUUID } from "node:crypto";
import { currentSeasonId, currentYear } from "../emergent/concordia-cycles.js";

const runsServer = (ctx) =>
  ["owner", "admin", "sovereign", "founder"].includes(ctx?.actor?.role)
  || ctx?.actor?.isAdmin === true
  || ctx?.actor?.system === true;

export default function registerRealmCouncilMacros(register) {
  register("realm_council", "open_session", async (ctx, input = {}) => {
    const db = ctx?.db;
    if (!db) return { ok: false, reason: "no_db" };
    if (!runsServer(ctx)) return { ok: false, reason: "operator_only" };
    const realmId = String(input?.realmId || "").trim();
    const seasonId = Number(input?.seasonId);
    const year = Number(input?.year) || 1;
    if (!realmId || !Number.isFinite(seasonId)) return { ok: false, reason: "missing_inputs" };
    return openSession(db, realmId, seasonId, year);
  });

  register("realm_council", "close_session", async (ctx, input = {}) => {
    const db = ctx?.db;
    if (!db) return { ok: false, reason: "no_db" };
    if (!runsServer(ctx)) return { ok: false, reason: "operator_only" };
    const sessionId = String(input?.sessionId || "").trim();
    if (!sessionId) return { ok: false, reason: "missing_inputs" };
    return closeSession(db, sessionId);
  });

  register("realm_council", "submit_petition", async (ctx, input = {}) => {
    const db = ctx?.db;
    const userId = ctx?.actor?.userId;
    if (!db) return { ok: false, reason: "no_db" };
    if (!userId) return { ok: false, reason: "no_user" };
    const sessionId = String(input?.sessionId || "").trim();
    const realmId = String(input?.realmId || "").trim();
    const topic = String(input?.topic || "").trim();
    if (!(sessionId || realmId) || !topic) return { ok: false, reason: "missing_inputs" };
    // Same signed-in/cap/rate/idempotency path as Town Square — the
    // legacy macro is not a side door around them. Callers that send
    // no key get a fresh one per press (rate still applies).
    const r = townPetition(db, {
      userId,
      realmId: realmId || undefined,
      sessionId: sessionId || undefined,
      topic,
      body: input?.body == null ? null : String(input.body),
      idempotencyKey: typeof input?.idempotencyKey === "string" && input.idempotencyKey.trim()
        ? input.idempotencyKey.trim()
        : randomUUID(),
      seasonId: currentSeasonId(db),
      year: currentYear(db),
    });
    if (!r.ok) return { ok: false, reason: r.error, message: r.message };
    return {
      ok: true, action: "submitted", petitionId: r.petition.id,
      sessionId: r.petition.sessionId, waiting: r.waiting,
      alreadyFiled: r.alreadyFiled, petition: r.petition,
    };
  });

  register("realm_council", "list_petitions", async (ctx, input = {}) => {
    const db = ctx?.db;
    if (!db) return { ok: false, reason: "no_db" };
    const sessionId = String(input?.sessionId || "").trim();
    if (!sessionId) return { ok: false, reason: "missing_inputs" };
    ensureTownSchema(db);
    const rows = db.prepare(`
      SELECT p.id, p.session_id, p.petitioner_kind, p.petitioner_id, p.topic, p.body,
             p.submitted_at, p.resolution, s.realm_id, s.status AS session_status,
             r.name AS realm_name
        FROM council_petitions p
        LEFT JOIN council_sessions s ON s.id = p.session_id
        LEFT JOIN realms r ON r.id = s.realm_id
       WHERE p.session_id = ? ORDER BY p.submitted_at ASC, p.rowid ASC
    `).all(sessionId);
    const me = ctx?.actor?.userId || null;
    return { ok: true, petitions: rows.map((row) => projectPetition(db, row, me)) };
  });

  register("realm_council", "cast_vote", async (ctx, input = {}) => {
    const db = ctx?.db;
    const userId = ctx?.actor?.userId;
    if (!db) return { ok: false, reason: "no_db" };
    if (!userId) return { ok: false, reason: "no_user" };
    const petitionId = String(input?.petitionId || "").trim();
    const vote = String(input?.vote || "").trim();
    if (!petitionId || !vote) return { ok: false, reason: "missing_inputs" };
    // Identity is the signed-in person, forced in townVote; a supplied
    // memberId that disagrees is refused and never recorded.
    const r = townVote(db, { userId, petitionId, vote, memberId: input?.memberId });
    return r.ok ? { ok: true, action: "voted", vote: r.vote, tally: r.tally } : { ok: false, reason: r.error };
  });

  register("realm_council", "tally", async (ctx, input = {}) => {
    const db = ctx?.db;
    if (!db) return { ok: false, reason: "no_db" };
    const petitionId = String(input?.petitionId || "").trim();
    if (!petitionId) return { ok: false, reason: "missing_inputs" };
    return { ok: true, ...tallyVotes(db, petitionId) };
  });

  register("realm_council", "lobby", async (ctx, input = {}) => {
    const db = ctx?.db;
    const userId = ctx?.actor?.userId;
    if (!db) return { ok: false, reason: "no_db" };
    if (!userId) return { ok: false, reason: "no_user" };
    const sessionId = String(input?.sessionId || "").trim();
    const memberNpcId = String(input?.memberNpcId || "").trim();
    const delta = Number(input?.delta) || 5;
    if (!sessionId || !memberNpcId) return { ok: false, reason: "missing_inputs" };
    return playerLobby(db, sessionId, userId, memberNpcId, delta);
  });

  register("realm_council", "open_sessions", async (ctx, input = {}) => {
    const db = ctx?.db;
    if (!db) return { ok: false, reason: "no_db" };
    return { ok: true, sessions: listOpenSessions(db, input?.realmId ? String(input.realmId) : null) };
  });
}
