// Concord Code claims (CC-PL-10). One live worker per ticket, held by a lease
// in cc_claims (migration 523). Plan §2.6: workers heartbeat every 30 s; a
// claim with no heartbeat for 120 s is FAILED LOUDLY: a `claim_failed` event,
// attempts+1 on the ticket, the claim row removed (the ticket is re-queued),
// and escalation (escalate.js) counts the claim_failed as a failure.
//
// Time is injected (`now`, unix seconds) so the pins run on a fake clock.
// Every write is one SQLite transaction; a takeover of an expired claim first
// fails the old one, so a silent worker is never replaced quietly.

export const HEARTBEAT_SEC = 30;
export const TTL_SEC = 120;
export const CLAIMABLE = Object.freeze(["OPEN", "REOPENED"]);

const nowSec = () => Math.floor(Date.now() / 1000);

function event(db, ticketId, userId, kind, data, at) {
  db.prepare("INSERT INTO cc_ticket_events (ticket_id, user_id, kind, data_json, at) VALUES (?, ?, ?, ?, ?)")
    .run(ticketId, userId, kind, JSON.stringify(data || {}), at);
}

function failClaim(db, row, now, why) {
  const silentFor = now - row.heartbeat_at;
  // The new attempt count rides in the event too: the ledger refolds cc_tickets from
  // event data on every append, so a bare UPDATE would be undone by the next event.
  const attempts = (db.prepare("SELECT attempts FROM cc_tickets WHERE id = ?").get(row.ticket_id)?.attempts || 0) + 1;
  event(db, row.ticket_id, row.user_id, "claim_failed", { worker_id: row.worker_id, run_id: row.run_id, silent_for_sec: silentFor, why, attempts }, now);
  db.prepare("UPDATE cc_tickets SET attempts = ?, updated_at = ? WHERE id = ?").run(attempts, now, row.ticket_id);
  db.prepare("DELETE FROM cc_claims WHERE ticket_id = ? AND worker_id = ?").run(row.ticket_id, row.worker_id);
  return { ticketId: row.ticket_id, userId: row.user_id, workerId: row.worker_id, runId: row.run_id, silentForSec: silentFor, why };
}

/**
 * Take the claim on a ticket. Refuses if a live claim exists. An expired
 * claim is failed loudly first, then taken over.
 * @returns {{ok:true, expiresAt:number, tookOver:object|null} | {ok:false, reason:string, holder?:string}}
 */
export function claimTicket(db, { ticketId, userId, workerId, runId = null, now = nowSec(), ttl = TTL_SEC } = {}) {
  if (!ticketId || !userId || !workerId) return { ok: false, reason: "invalid_input" };
  return db.transaction(() => {
    const t = db.prepare("SELECT user_id, status FROM cc_tickets WHERE id = ?").get(ticketId);
    if (!t) return { ok: false, reason: "not_found" };
    if (t.user_id !== String(userId)) return { ok: false, reason: "not_owner" };
    if (!CLAIMABLE.includes(t.status)) return { ok: false, reason: "not_claimable", status: t.status };
    const cur = db.prepare("SELECT * FROM cc_claims WHERE ticket_id = ?").get(ticketId);
    let tookOver = null;
    if (cur) {
      if (cur.expires_at > now) return { ok: false, reason: cur.worker_id === workerId ? "already_yours" : "claimed", holder: cur.worker_id };
      tookOver = failClaim(db, cur, now, "expired_on_takeover");
    }
    db.prepare("INSERT INTO cc_claims (ticket_id, user_id, worker_id, run_id, claimed_at, heartbeat_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(ticketId, String(userId), workerId, runId, now, now, now + ttl);
    event(db, ticketId, String(userId), "claimed", { worker_id: workerId, run_id: runId }, now);
    return { ok: true, expiresAt: now + ttl, tookOver };
  }).immediate();
}

/**
 * Extend a live claim. A worker whose claim is gone or expired gets
 * claim_lost and must stop (die loudly; never keep writing).
 */
export function heartbeat(db, { ticketId, workerId, now = nowSec(), ttl = TTL_SEC } = {}) {
  const r = db.prepare("UPDATE cc_claims SET heartbeat_at = ?, expires_at = ? WHERE ticket_id = ? AND worker_id = ? AND expires_at > ?")
    .run(now, now + ttl, ticketId, workerId, now);
  return r.changes === 1 ? { ok: true, expiresAt: now + ttl } : { ok: false, reason: "claim_lost" };
}

/** Give a claim back (the worker finished or stopped cleanly). */
export function releaseClaim(db, { ticketId, workerId, outcome = "released", now = nowSec() } = {}) {
  return db.transaction(() => {
    const cur = db.prepare("SELECT * FROM cc_claims WHERE ticket_id = ? AND worker_id = ?").get(ticketId, workerId);
    if (!cur) return { ok: false, reason: "claim_lost" };
    db.prepare("DELETE FROM cc_claims WHERE ticket_id = ? AND worker_id = ?").run(ticketId, workerId);
    event(db, ticketId, cur.user_id, "released", { worker_id: workerId, run_id: cur.run_id, outcome: String(outcome).slice(0, 40) }, now);
    return { ok: true };
  }).immediate();
}

/**
 * Fail every claim whose lease ran out. Call it from the pump tick.
 * @param {{ now?: number, onFailed?: (f:object)=>void }} [o]  onFailed is for the UI's red lane; it never blocks the sweep.
 * @returns {object[]} the failed claims
 */
export function sweepExpired(db, { now = nowSec(), onFailed = null } = {}) {
  const failed = db.transaction(() => db.prepare("SELECT * FROM cc_claims WHERE expires_at <= ? ORDER BY expires_at").all(now)
    .map((row) => failClaim(db, row, now, "no_heartbeat"))).immediate();
  if (typeof onFailed === "function") for (const f of failed) { try { onFailed(f); } catch { /* the sweep never stops for a listener */ } }
  return failed;
}

export function getClaim(db, ticketId) {
  return db.prepare("SELECT * FROM cc_claims WHERE ticket_id = ?").get(ticketId) || null;
}
