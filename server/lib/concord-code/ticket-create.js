// Concord Code lane-ticket creation hook (CB-1592, GB-1712).
//
// The lane runtime (lanes.js) consumes cc_tickets, but until now tickets were
// created only inside tests, the planner's own flow, or a JSONL import — no
// gated surface existed for a caller (a desk harness, a future route in the
// server.js wiring) to put a ticket into the lanes. This hook is that surface:
//
//   createLaneTicket  — one ticket, through ledger.openTicket (an `opened`
//                       event, status OPEN, unbatched; formBatches and the
//                       claim lease take it from there).
//   deleteLaneTicket  — the cleanup pair: removes the ticket's own cc_* rows
//                       (claim, events, ticket) so a probe or fixture never
//                       leaks into the ledger. An emptied batch row is left:
//                       batches are shared across tickets and an empty held
//                       batch is inert.
//
// Both are flag-gated the same way as the lanes themselves
// (CONCORD_CODE_PIPELINE + CONCORD_CODE_LANES, via codeFlag — both default
// off) and write cc_* tables only.
import { codeFlag } from "./flags.js";
import { tablesReady, openTicket } from "./ledger.js";

/** Creation and cleanup run only when both lane flags are on. */
export function laneTicketCreateEnabled(env = process.env) {
  return codeFlag("PIPELINE", env) && codeFlag("LANES", env);
}

/**
 * Create one lane ticket for a member.
 * @returns {{ ok: true, ticketId: string } | { ok: false, reason: string }}
 *   reason "disabled" (flags off) | "invalid_input" | "tables_missing" |
 *   "exists" (a ticket with this id is already in the ledger).
 */
export function createLaneTicket(db, { userId, ticket, env = process.env } = {}) {
  if (!laneTicketCreateEnabled(env)) return { ok: false, reason: "disabled" };
  if (!db || !userId || !ticket?.id || !ticket?.title) return { ok: false, reason: "invalid_input" };
  if (!tablesReady(db)) return { ok: false, reason: "tables_missing" };
  const r = openTicket(db, {
    userId,
    ticket: { ...ticket, id: String(ticket.id).slice(0, 200), title: String(ticket.title).slice(0, 300) },
  });
  return r.ok ? { ok: true, ticketId: String(ticket.id) } : r;
}

/**
 * Remove one lane ticket and its claim/event rows. Owner-checked: a caller
 * can only clean up its own tickets.
 * @returns {{ ok: true, ticketId: string } | { ok: false, reason: string }}
 */
export function deleteLaneTicket(db, { userId, ticketId, env = process.env } = {}) {
  if (!laneTicketCreateEnabled(env)) return { ok: false, reason: "disabled" };
  if (!db || !userId || !ticketId) return { ok: false, reason: "invalid_input" };
  if (!tablesReady(db)) return { ok: false, reason: "tables_missing" };
  const id = String(ticketId);
  const row = db.prepare("SELECT user_id FROM cc_tickets WHERE id = ?").get(id);
  if (!row) return { ok: false, reason: "not_found" };
  if (row.user_id !== String(userId)) return { ok: false, reason: "not_owner" };
  db.transaction(() => {
    db.prepare("DELETE FROM cc_claims WHERE ticket_id = ?").run(id);
    db.prepare("DELETE FROM cc_ticket_events WHERE ticket_id = ?").run(id);
    db.prepare("DELETE FROM cc_tickets WHERE id = ?").run(id);
  })();
  return { ok: true, ticketId: id };
}
