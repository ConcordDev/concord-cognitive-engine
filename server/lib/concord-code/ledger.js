// server/lib/concord-code/ledger.js
//
// Concord Code ledger store (CC-PL-02). Append-only ticket events in
// cc_ticket_events; cc_tickets is the fold ("later lines override", the same
// rule as audit/fix-list/fix_tickets.jsonl + records/). JSONL import/export is
// compatible with the fix-list schema (+ `kickback`), and byte-stable: an
// imported line is stored verbatim and exported verbatim.
//
// Library only. Tables come from migration 523; every function degrades to
// { ok:false, reason:'tables_missing' } without them. Nothing live calls this
// unless CONCORD_CODE_PIPELINE is on (checked by the caller).

import crypto from "node:crypto";

export const STATUSES = Object.freeze(["OPEN", "FIXED_PENDING_VERIFY", "VERIFIED", "REOPENED", "NEEDS_HUMAN"]);
export const SEVERITIES = Object.freeze(["critical", "high", "medium", "low"]);
// Event kinds the pipeline writes. `row` is an imported fix-list line, stored as-is.
export const EVENT_KINDS = Object.freeze([
  "row", "opened", "update", "status", "claimed", "claim_failed", "released", "kickback", "tier", "batched", "receipt", "pin",
  // The red check: the pin run once against the committed code on the member's device. No status change.
  "pin_red",
  // Shipping a verified fix: committed to the project, or a GitHub push proposed / done / failed.
  "applied", "push_proposed", "pushed", "push_failed",
  // A cockpit run for the ticket ended failed (CC-PL-09). escalate.js counts it.
  "failure",
  // A lane run's proposed edit to one file (lane-tools.js propose_patch): the new text, held on the ticket.
  "lane_patch",
  // The member wrote a lane's fix into the project (routes/concord-code.js take-lane-fix). Not a verification.
  "lane_fix_taken",
]);
// Transitions the pipeline may make (imported rows are history and are not policed).
const TRANSITIONS = Object.freeze({
  OPEN: ["FIXED_PENDING_VERIFY", "NEEDS_HUMAN"],
  FIXED_PENDING_VERIFY: ["VERIFIED", "REOPENED", "OPEN", "NEEDS_HUMAN"],
  REOPENED: ["FIXED_PENDING_VERIFY", "NEEDS_HUMAN"],
  NEEDS_HUMAN: ["OPEN"],
  VERIFIED: ["REOPENED"],
});

export function tablesReady(db) {
  try {
    return db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name IN ('cc_requests','cc_tickets','cc_ticket_events')").get().n === 3;
  } catch {
    return false;
  }
}

/** Upper-case status; the fix list carries a few lowercase `open` rows. */
export function normalizeStatus(s) {
  const v = String(s ?? "").trim().toUpperCase();
  return v || null;
}

export function normalizeSeverity(s) {
  const v = String(s ?? "").trim().toLowerCase();
  return SEVERITIES.includes(v) ? v : (v || null);
}

/** Fold a list of row objects (in order) into one ticket: later fields override. */
export function foldRows(rows) {
  const merged = {};
  for (const r of rows) Object.assign(merged, r);
  if ("status" in merged) merged.status = normalizeStatus(merged.status);
  if ("severity" in merged) merged.severity = normalizeSeverity(merged.severity);
  return merged;
}

const newId = (p) => `${p}_${crypto.randomBytes(8).toString("hex")}`;

export function createRequest(db, { userId, repoKind, repoRef, request }) {
  if (!tablesReady(db)) return { ok: false, reason: "tables_missing" };
  if (!userId || !request || !repoRef || !["github", "concord"].includes(repoKind)) return { ok: false, reason: "invalid_input" };
  const id = newId("ccr");
  db.prepare("INSERT INTO cc_requests (id, user_id, repo_kind, repo_ref, request) VALUES (?,?,?,?,?)")
    .run(id, String(userId), repoKind, String(repoRef).slice(0, 500), String(request).slice(0, 4000));
  return { ok: true, id };
}

function refold(db, ticketId, userId) {
  const events = db.prepare("SELECT kind, data_json FROM cc_ticket_events WHERE ticket_id = ? ORDER BY seq").all(ticketId);
  const rows = [];
  for (const e of events) {
    try { rows.push(JSON.parse(e.data_json)); } catch { /* a corrupt event never breaks the fold */ }
  }
  const t = foldRows(rows);
  const title = String(t.title || t.id || ticketId).slice(0, 300);
  db.prepare(`
    INSERT INTO cc_tickets (id, request_id, user_id, title, severity, tier, status, root_cause_group, batch_id, pattern_id, attempts, data_json, updated_at)
    VALUES (@id, @request_id, @user_id, @title, @severity, @tier, @status, @rcg, @batch, @pattern, @attempts, @data, unixepoch())
    ON CONFLICT(id) DO UPDATE SET request_id=excluded.request_id, title=excluded.title, severity=excluded.severity, tier=excluded.tier,
      status=excluded.status, root_cause_group=excluded.root_cause_group, batch_id=excluded.batch_id, pattern_id=excluded.pattern_id,
      attempts=excluded.attempts, data_json=excluded.data_json, updated_at=unixepoch()
  `).run({
    id: ticketId, request_id: t.request_id ?? null, user_id: String(userId), title,
    severity: t.severity ?? null, tier: t.tier ?? null, status: t.status || "OPEN",
    rcg: t.root_cause_group ?? null, batch: t.batch_id ?? null, pattern: t.pattern_id ?? null,
    attempts: Number.isInteger(t.attempts) ? t.attempts : 0, data: JSON.stringify(t),
  });
  return t;
}

/**
 * Append one event and refold. `data` is merged over the ticket ("later
 * overrides"). A `status` change is checked against TRANSITIONS against the
 * ticket's current folded status.
 * @returns {{ok:true, ticket:object} | {ok:false, reason:string}}
 */
export function appendEvent(db, { ticketId, userId, kind, data = {}, raw = null }) {
  if (!tablesReady(db)) return { ok: false, reason: "tables_missing" };
  if (!ticketId || !userId || !EVENT_KINDS.includes(kind)) return { ok: false, reason: "invalid_input" };
  const existing = db.prepare("SELECT user_id, status FROM cc_tickets WHERE id = ?").get(ticketId);
  if (existing && existing.user_id !== String(userId)) return { ok: false, reason: "not_owner" };
  if (kind !== "row" && data.status !== undefined) {
    const to = normalizeStatus(data.status);
    if (!STATUSES.includes(to)) return { ok: false, reason: "unknown_status" };
    const from = existing?.status || null;
    if (from && from !== to && !(TRANSITIONS[from] || []).includes(to)) return { ok: false, reason: "illegal_transition", from, to };
    if (!from && to !== "OPEN") return { ok: false, reason: "illegal_transition", from: null, to };
  }
  const body = raw != null ? String(raw) : JSON.stringify({ id: ticketId, ...data });
  const run = db.transaction(() => {
    db.prepare("INSERT INTO cc_ticket_events (ticket_id, user_id, kind, data_json) VALUES (?,?,?,?)").run(ticketId, String(userId), kind, body);
    return refold(db, ticketId, userId);
  });
  return { ok: true, ticket: run() };
}

export function openTicket(db, { userId, ticket }) {
  if (!ticket?.id || !ticket?.title) return { ok: false, reason: "invalid_input" };
  if (tablesReady(db) && db.prepare("SELECT 1 FROM cc_tickets WHERE id = ?").get(ticket.id)) return { ok: false, reason: "exists" };
  return appendEvent(db, { ticketId: ticket.id, userId, kind: "opened", data: { ...ticket, status: "OPEN" } });
}

export function getTicket(db, ticketId, userId) {
  if (!tablesReady(db)) return null;
  const r = db.prepare("SELECT * FROM cc_tickets WHERE id = ? AND user_id = ?").get(ticketId, String(userId));
  if (!r) return null;
  let data = {};
  try { data = JSON.parse(r.data_json); } catch { /* keep empty */ }
  return { ...data, id: r.id, status: r.status, severity: r.severity, tier: r.tier, batch_id: r.batch_id, attempts: r.attempts };
}

export function listTickets(db, userId, { requestId = null, status = null, limit = 500 } = {}) {
  if (!tablesReady(db)) return [];
  const rows = db.prepare(`SELECT id FROM cc_tickets WHERE user_id = ? ${requestId ? "AND request_id = ?" : ""} ${status ? "AND status = ?" : ""} ORDER BY created_at, id LIMIT ?`)
    .all(...[String(userId), requestId, status].filter((v) => v !== null), Math.min(5000, limit));
  return rows.map((r) => getTicket(db, r.id, userId));
}

export function listEvents(db, ticketId, userId) {
  if (!tablesReady(db)) return [];
  return db.prepare("SELECT seq, kind, data_json, at FROM cc_ticket_events WHERE ticket_id = ? AND user_id = ? ORDER BY seq").all(ticketId, String(userId))
    .map((e) => { let data = null; try { data = JSON.parse(e.data_json); } catch { /* raw */ } return { seq: e.seq, kind: e.kind, at: e.at, data }; });
}

/**
 * Import fix-list JSONL text (fix_tickets.jsonl or records/*.jsonl). Every
 * non-blank line with an `id` becomes a `row` event stored byte-for-byte.
 * Malformed lines are counted, never dropped silently.
 */
export function importJsonl(db, userId, text) {
  if (!tablesReady(db)) return { ok: false, reason: "tables_missing" };
  let imported = 0;
  const malformed = [];
  const lines = String(text || "").split("\n");
  const run = db.transaction(() => {
    lines.forEach((line, i) => {
      if (!line.trim()) return;
      let o;
      try { o = JSON.parse(line); } catch { malformed.push(i + 1); return; }
      if (!o || typeof o !== "object" || !o.id) { malformed.push(i + 1); return; }
      const r = appendEvent(db, { ticketId: String(o.id), userId, kind: "row", raw: line });
      if (r.ok) imported += 1; else malformed.push(i + 1);
    });
  });
  run();
  return { ok: true, imported, malformed };
}

/**
 * Export a member's events as fix-list JSONL, in event order. Imported rows
 * come back byte-for-byte; pipeline events export as their JSON body (the
 * same field names the fix list uses, plus `kickback`).
 */
export function exportJsonl(db, userId, { ticketIds = null } = {}) {
  if (!tablesReady(db)) return "";
  const rows = db.prepare("SELECT ticket_id, data_json FROM cc_ticket_events WHERE user_id = ? ORDER BY seq").all(String(userId));
  const keep = ticketIds ? new Set(ticketIds) : null;
  const out = rows.filter((r) => !keep || keep.has(r.ticket_id)).map((r) => r.data_json);
  return out.length ? `${out.join("\n")}\n` : "";
}

/** A structured kick-back (CC-MEM-09 schema): who sent the ticket back, and why. */
export function recordKickback(db, { ticketId, userId, by, reason }) {
  const kickback = { by: String(by || "").slice(0, 120), reason: String(reason || "").slice(0, 500), at: new Date().toISOString() };
  const cur = getTicket(db, ticketId, userId);
  if (!cur) return { ok: false, reason: "unknown_ticket" };
  const status = cur.status === "FIXED_PENDING_VERIFY" ? "OPEN" : undefined;
  return appendEvent(db, { ticketId, userId, kind: "kickback", data: { kickback, attempts: (cur.attempts || 0) + 1, ...(status ? { status } : {}) } });
}
