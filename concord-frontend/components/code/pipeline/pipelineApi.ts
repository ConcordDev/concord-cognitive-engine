/**
 * Calls to the Concord Code request routes (server/routes/concord-code.js):
 * create a request, plan it (a preview), start the kept tickets, read the board.
 *
 * Goes through the shared axios client so a cookie-signed-in browser sends its
 * CSRF token. Every answer, including an error, comes back as { status, body };
 * nothing here invents a ticket or a status.
 */

import { api } from '@/lib/api/client';
import { foldBoard, type BoardTicket, type TicketEvent } from './board';
import type { DroppedTicket, PlanResult, PlannedTicket } from './RequestComposer';

type Body = Record<string, unknown> | null;
export type Send = (method: 'GET' | 'POST', url: string, body?: unknown) => Promise<{ status: number; body: Body }>;

export const sendViaApi: Send = async (method, url, body) => {
  try {
    const r = await api.request({ method, url, data: body, validateStatus: () => true });
    return { status: r.status, body: r.data && typeof r.data === 'object' ? (r.data as Body) : null };
  } catch {
    return { status: 0, body: null };
  }
};

const err = (b: Body, fallback: string) => (b && typeof b.error === 'string' ? b.error : fallback);

/** Create a request for a Concord project and plan it. The plan is a preview: nothing is saved yet. */
export async function planForProject(
  a: { projectId: string; request: string; paths: string[] },
  send: Send = sendViaApi,
): Promise<{ requestId: string | null; plan: PlanResult }> {
  const c = await send('POST', '/api/concord-code/requests', { repoKind: 'concord', repoRef: a.projectId, request: a.request });
  const req = c.body?.request as { id?: unknown } | undefined;
  if (c.status !== 200 || typeof req?.id !== 'string') {
    return { requestId: null, plan: { ok: false, reason: c.status === 0 ? 'unreachable' : err(c.body, `http_${c.status}`) } };
  }
  const p = await send('POST', `/api/concord-code/requests/${encodeURIComponent(req.id)}/plan`, { files: a.paths.map((path) => ({ path })) });
  if (p.status === 409 && err(p.body, '') === 'planner_off') return { requestId: req.id, plan: { ok: false, reason: 'planner_disabled' } };
  const b = p.body;
  if (p.status !== 200 || !b) return { requestId: req.id, plan: { ok: false, reason: p.status === 0 ? 'unreachable' : err(b, `http_${p.status}`) } };
  const dropped = (Array.isArray(b.dropped) ? b.dropped : []) as DroppedTicket[];
  if (b.ok !== true) return { requestId: req.id, plan: { ok: false, reason: typeof b.reason === 'string' ? b.reason : 'unknown', dropped } };
  const tickets = (Array.isArray(b.tickets) ? b.tickets : []) as PlannedTicket[];
  return { requestId: req.id, plan: { ok: true, tickets, dropped } };
}

/** Start the tickets the person kept (ids from the server's own plan; titles as edited). */
export async function startTickets(requestId: string, tickets: PlannedTicket[], send: Send = sendViaApi): Promise<{ ok: true; opened: string[] } | { ok: false; error: string }> {
  const r = await send('POST', `/api/concord-code/requests/${encodeURIComponent(requestId)}/start`, { tickets: tickets.map((t) => ({ id: t.id, title: t.title })) });
  if (r.status === 200 && r.body?.ok === true && Array.isArray(r.body.opened)) return { ok: true, opened: r.body.opened as string[] };
  return { ok: false, error: r.status === 0 ? 'unreachable' : err(r.body, `http_${r.status}`) };
}

/** The board for one request, folded from the ledger's own events. */
export async function loadBoard(requestId: string, send: Send = sendViaApi): Promise<{ ok: true; tickets: BoardTicket[] } | { ok: false; error: string }> {
  const l = await send('GET', `/api/concord-code/requests/${encodeURIComponent(requestId)}/tickets`);
  if (l.status !== 200 || !Array.isArray(l.body?.tickets)) return { ok: false, error: l.status === 0 ? 'unreachable' : err(l.body, `http_${l.status}`) };
  const events: TicketEvent[] = [];
  for (const t of l.body.tickets as { id?: unknown }[]) {
    if (typeof t?.id !== 'string') continue;
    const e = await send('GET', `/api/concord-code/tickets/${encodeURIComponent(t.id)}/events`);
    if (e.status !== 200 || !Array.isArray(e.body?.events)) return { ok: false, error: err(e.body, `http_${e.status}`) };
    for (const ev of e.body.events as TicketEvent[]) events.push({ ticketId: t.id, seq: ev.seq, kind: ev.kind, data: (ev.data as Record<string, unknown>) || {} });
  }
  return { ok: true, tickets: foldBoard(events) };
}
