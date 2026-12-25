// What the councils said and did, kept in the database (migration 554).

const DAY = 86_400_000;

const toSession = (r) => ({
  id: r.id, ownerId: r.owner_id, proposalId: r.proposal_id, question: r.question, domain: r.domain, context: r.context || "",
  // One that never finished was cut off by a restart.
  status: r.status === "deliberating" && Date.now() - Date.parse(r.started_at) > DAY / 24 ? "interrupted" : r.status,
  opinions: JSON.parse(r.opinions_json), votes: JSON.parse(r.votes_json),
  consensus: r.consensus, confidence: r.confidence, startedAt: r.started_at, completedAt: r.completed_at,
});

/** Save a brain council session as it stands. Called when it opens and when it ends. */
export function saveSession(db, s) {
  db.prepare(`
    INSERT INTO brain_council_sessions (id, owner_id, proposal_id, question, domain, context, status, opinions_json, votes_json, consensus, confidence, started_at, completed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET status = excluded.status, opinions_json = excluded.opinions_json, votes_json = excluded.votes_json,
      consensus = excluded.consensus, confidence = excluded.confidence, completed_at = excluded.completed_at
  `).run(s.id, s.ownerId || null, s.proposalId || null, s.question, s.domain || null, s.context || null, s.status,
    JSON.stringify(s.opinions), JSON.stringify(s.votes), s.consensus, s.confidence, s.startedAt, s.completedAt);
}

/** Newest first. `ownerId: null` means everyone's, for an admin. */
export function listSessions(db, { ownerId, limit = 20 }) {
  const n = Math.min(100, Math.max(1, Math.floor(Number(limit)) || 20));
  return {
    sessions: db.prepare("SELECT * FROM brain_council_sessions WHERE (? IS NULL OR owner_id = ?) ORDER BY started_at DESC, rowid DESC LIMIT ?").all(ownerId, ownerId, n).map(toSession),
    total: db.prepare("SELECT COUNT(*) FROM brain_council_sessions WHERE (? IS NULL OR owner_id = ?)").pluck().get(ownerId, ownerId),
  };
}

export function getSession(db, id) {
  const row = db.prepare("SELECT * FROM brain_council_sessions WHERE id = ?").get(String(id));
  return row ? toSession(row) : null;
}

/** The council's finished answer about a proposal, or one still under way. */
export function sessionForProposal(db, proposalId) {
  const rows = db.prepare("SELECT * FROM brain_council_sessions WHERE proposal_id = ? ORDER BY started_at DESC, rowid DESC LIMIT 5").all(proposalId).map(toSession);
  return rows.find((s) => s.status === "complete" || s.status === "deliberating") || null;
}

export function saveAtlasAction(db, e) {
  db.prepare("INSERT OR IGNORE INTO atlas_council_actions (event_id, ts, actor, action, dtu_id, event_json) VALUES (?, ?, ?, ?, ?, ?)")
    .run(e.eventId, e.ts, String(e.actor), e.action, String(e.dtuId), JSON.stringify(e));
}

export function listAtlasActions(db, { dtuId = null, actionType = null, limit = 50, offset = 0 } = {}) {
  const by = [dtuId, dtuId, actionType, actionType];
  return {
    actions: db.prepare("SELECT event_json FROM atlas_council_actions WHERE (? IS NULL OR dtu_id = ?) AND (? IS NULL OR action = ?) ORDER BY ts DESC, rowid DESC LIMIT ? OFFSET ?").pluck()
      .all(...by, Math.min(200, Math.max(1, Math.floor(Number(limit)) || 50)), Math.max(0, Math.floor(Number(offset)) || 0)).map((j) => JSON.parse(j)),
    total: db.prepare("SELECT COUNT(*) FROM atlas_council_actions WHERE (? IS NULL OR dtu_id = ?) AND (? IS NULL OR action = ?)").pluck().get(...by),
  };
}
