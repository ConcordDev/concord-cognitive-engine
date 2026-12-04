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
import { runPinProtocol, runPinRed, type PinRunner, type PinVerdict, type PinRedResult } from '../pinProtocol';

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
  return planForRepo({ repoKind: 'concord', repoRef: a.projectId, request: a.request, paths: a.paths }, send);
}

/** Create a request for a Concord project or a GitHub repo and plan it against `paths`. */
export async function planForRepo(
  a: { repoKind: 'concord' | 'github'; repoRef: string; request: string; paths: string[] },
  send: Send = sendViaApi,
): Promise<{ requestId: string | null; plan: PlanResult }> {
  const c = await send('POST', '/api/concord-code/requests', { repoKind: a.repoKind, repoRef: a.repoRef, request: a.request });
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
/** The Concord project a GitHub repo was imported into when its tickets started. */
export interface ImportedProject { from: string; projectId: string; name: string | null; files: number }

export async function startTickets(requestId: string, tickets: PlannedTicket[], send: Send = sendViaApi): Promise<
  { ok: true; opened: string[]; imported: ImportedProject | null } | { ok: false; error: string; reason?: string }
> {
  const r = await send('POST', `/api/concord-code/requests/${encodeURIComponent(requestId)}/start`, { tickets: tickets.map((t) => ({ id: t.id, title: t.title })) });
  if (r.status === 200 && r.body?.ok === true && Array.isArray(r.body.opened)) {
    const im = r.body.imported as { from?: unknown; files?: unknown; project?: { id?: unknown; name?: unknown } } | undefined;
    const imported = im && typeof im.project?.id === 'string'
      ? { from: typeof im.from === 'string' ? im.from : '', projectId: im.project.id, name: typeof im.project.name === 'string' ? im.project.name : null, files: typeof im.files === 'number' ? im.files : 0 }
      : null;
    return { ok: true, opened: r.body.opened as string[], imported };
  }
  const reason = typeof r.body?.reason === 'string' ? r.body.reason : undefined;
  return { ok: false, error: r.status === 0 ? 'unreachable' : err(r.body, `http_${r.status}`), ...(reason ? { reason } : {}) };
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

export type PinStage = 'job' | 'redeem' | 'run' | 'receipt';
export type PinOutcome =
  | { ok: true; verdict: PinVerdict; execution: string; receiptId: string | null; refused: string | null; ticketStatus: string | null }
  | { ok: false; stage: PinStage; error: string; verdict?: PinVerdict };

/**
 * Run one ticket's pin on this device (CC-RV-01 from the board).
 * 1. The server reads the file at the project's last commit, the saved fix and the
 *    saved pin test, and issues a one-time device job carrying those copies.
 * 2. This browser redeems the job and runs the pin twice through the local runner:
 *    it must fail on the committed file and pass on the fix.
 * 3. The counts go back; the server checks them against the job it issued, signs a
 *    change receipt and records the run on the ticket. Only the server moves a status.
 * The run is client-attested ("ran on your device"); nothing here claims more.
 */
/**
 * Put a lane's proposed fix into the member's project (POST /tickets/:id/take-lane-fix).
 * The server refuses if the file changed since the lane read it; the ticket stays
 * "Fixed, not verified" until a pin holds on this device.
 */
/** Hand a ticket that waits for a person back to the lanes (POST /tickets/:id/reopen). */
export async function reopenTicket(ticketId: string, send: Send = sendViaApi): Promise<{ ok: true } | { ok: false; error: string }> {
  const r = await send('POST', `/api/concord-code/tickets/${encodeURIComponent(ticketId)}/reopen`, {});
  if (r.status !== 200 || r.body?.ok !== true) return { ok: false, error: r.status === 0 ? 'unreachable' : err(r.body, `http_${r.status}`) };
  return { ok: true };
}

export async function takeLaneFix(
  a: { ticketId: string; projectId: string },
  send: Send = sendViaApi,
): Promise<{ ok: true; taken: string[] } | { ok: false; error: string }> {
  const r = await send('POST', `/api/concord-code/tickets/${encodeURIComponent(a.ticketId)}/take-lane-fix`, { projectId: a.projectId });
  if (r.status !== 200 || r.body?.ok !== true) return { ok: false, error: r.status === 0 ? 'unreachable' : err(r.body, `http_${r.status}`) };
  const paths = (r.body.taken as { paths?: unknown } | undefined)?.paths;
  const taken = Array.isArray(paths) ? paths.filter((x): x is string => typeof x === 'string') : [];
  return { ok: true, taken };
}

export async function pinTicket(
  a: { ticketId: string; projectId: string; path: string; pinPath: string },
  send: Send = sendViaApi,
  runner?: PinRunner,
): Promise<PinOutcome> {
  const j = await send('POST', `/api/concord-code/tickets/${encodeURIComponent(a.ticketId)}/pin-job`, { projectId: a.projectId, path: a.path, pinPath: a.pinPath });
  const job = j.body?.job as { id?: unknown } | undefined;
  if (j.status !== 200 || typeof job?.id !== 'string' || typeof j.body?.token !== 'string' || typeof j.body?.patchHash !== 'string') {
    return { ok: false, stage: 'job', error: j.status === 0 ? 'unreachable' : err(j.body, `http_${j.status}`) };
  }
  const jobId = job.id;
  const patchHash = j.body.patchHash as string;
  const r = await send('POST', `/api/concord-code/jobs/${encodeURIComponent(jobId)}/redeem`, { token: j.body.token });
  const payload = (r.body?.job as { payload?: Record<string, unknown> } | undefined)?.payload;
  if (r.status !== 200 || !payload || typeof payload.pristine !== 'string' || typeof payload.fixed !== 'string' || typeof payload.pinTest !== 'string' || typeof payload.language !== 'string') {
    return { ok: false, stage: 'redeem', error: r.status === 0 ? 'unreachable' : err(r.body, r.status === 200 ? 'bad_job' : `http_${r.status}`) };
  }
  const started = Date.now();
  const verdict = await runPinProtocol({ pristineSource: payload.pristine, fixedSource: payload.fixed, pinTest: payload.pinTest, language: payload.language }, runner);
  const leg = (l: PinVerdict['pristine']) => (l ? { ran: l.ran, total: l.total, passed: l.passed, failed: l.failed } : { ran: false, total: 0, passed: 0, failed: 0 });
  const device = {
    execution: verdict.execution, runner: 'browser', language: payload.language, pinPath: payload.pinPath,
    patchHash, pristine: leg(verdict.pristine), fixed: leg(verdict.fixed), elapsedMs: Date.now() - started,
  };
  const c = await send('POST', `/api/concord-code/jobs/${encodeURIComponent(jobId)}/receipt`, { device });
  const receipt = c.body?.receipt as { execution?: unknown; deviceRefused?: unknown; signature?: { digest?: unknown } } | undefined;
  if (c.status !== 200 || !receipt) return { ok: false, stage: 'receipt', error: c.status === 0 ? 'unreachable' : err(c.body, `http_${c.status}`), verdict };
  const ticket = c.body?.ticket as { status?: unknown } | undefined;
  return {
    ok: true,
    verdict,
    execution: typeof receipt.execution === 'string' ? receipt.execution : 'NOT_EXECUTED',
    receiptId: typeof receipt.signature?.digest === 'string' ? receipt.signature.digest : null,
    refused: typeof receipt.deviceRefused === 'string' ? receipt.deviceRefused : null,
    ticketStatus: typeof ticket?.status === 'string' ? ticket.status : null,
  };
}

export type RedOutcome =
  | { ok: true; result: PinRedResult; recorded: boolean; ticketStatus: string | null }
  | { ok: false; stage: PinStage; error: string; result?: PinRedResult };

/**
 * The red check from the board: the server reads the committed file and the pin
 * test; this browser runs the pin once against the committed file; the server
 * records what it saw on the ticket. Not a receipt, and no status moves.
 */
export async function pinRedCheck(
  a: { ticketId: string; projectId: string; path: string; pinPath: string },
  send: Send = sendViaApi,
  runner?: PinRunner,
): Promise<RedOutcome> {
  const j = await send('POST', `/api/concord-code/tickets/${encodeURIComponent(a.ticketId)}/pin-red-job`, { projectId: a.projectId, path: a.path, pinPath: a.pinPath });
  const job = j.body?.job as { id?: unknown } | undefined;
  if (j.status !== 200 || typeof job?.id !== 'string' || typeof j.body?.token !== 'string' || typeof j.body?.patchHash !== 'string') {
    return { ok: false, stage: 'job', error: j.status === 0 ? 'unreachable' : err(j.body, `http_${j.status}`) };
  }
  const r = await send('POST', `/api/concord-code/jobs/${encodeURIComponent(job.id)}/redeem`, { token: j.body.token });
  const payload = (r.body?.job as { payload?: Record<string, unknown> } | undefined)?.payload;
  if (r.status !== 200 || !payload || typeof payload.pristine !== 'string' || typeof payload.pinTest !== 'string' || typeof payload.language !== 'string') {
    return { ok: false, stage: 'redeem', error: r.status === 0 ? 'unreachable' : err(r.body, r.status === 200 ? 'bad_job' : `http_${r.status}`) };
  }
  const started = Date.now();
  const result = await runPinRed({ pristineSource: payload.pristine, pinTest: payload.pinTest, language: payload.language }, runner);
  const l = result.leg;
  const device = {
    execution: result.execution, runner: 'browser', language: payload.language, pinPath: payload.pinPath, patchHash: j.body.patchHash,
    pristine: l ? { ran: l.ran, total: l.total, passed: l.passed, failed: l.failed } : { ran: false, total: 0, passed: 0, failed: 0 },
    elapsedMs: Date.now() - started,
  };
  const c = await send('POST', `/api/concord-code/jobs/${encodeURIComponent(job.id)}/red-report`, { device });
  if (c.status !== 200 || c.body?.ok !== true) return { ok: false, stage: 'receipt', error: c.status === 0 ? 'unreachable' : err(c.body, `http_${c.status}`), result };
  const ticket = c.body.ticket as { status?: unknown } | undefined;
  return { ok: true, result, recorded: true, ticketStatus: typeof ticket?.status === 'string' ? ticket.status : null };
}
