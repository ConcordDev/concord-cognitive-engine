import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import PipelinePane from '@/components/code/pipeline/PipelinePane';
import { planForProject, startTickets, loadBoard, type Send } from '@/components/code/pipeline/pipelineApi';

/**
 * The Fix pipeline flow in Proof: request → plan preview → start → board, all on the
 * server's own answers (server/routes/concord-code.js). Fails on main: there is no
 * pipelineApi and the pane mounts no composer or board.
 */
const res = (status: number, body?: unknown) => ({ status, ok: status >= 200 && status < 300, json: async () => body }) as Response;
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const TICKET = { id: 'CC-AAAA0001', key: 't1', title: 'Cart total ignores quantity', tier: 'MID', suspected_area: ['src/cart.js'] };
function fakeServer(over: Partial<Record<string, (body: unknown) => { status: number; body: Record<string, unknown> | null }>> = {}) {
  const calls: { method: string; url: string; body: unknown }[] = [];
  const send: Send = async (method, url, body) => {
    calls.push({ method, url, body });
    const route = `${method} ${url.replace(/ccr_[^/]+/, ':id').replace(/CC-[A-Z0-9]+/, ':tid')}`;
    const h = over[route];
    if (h) return h(body);
    switch (route) {
      case 'POST /api/concord-code/requests': return { status: 200, body: { ok: true, request: { id: 'ccr_1' } } };
      case 'POST /api/concord-code/requests/:id/plan': return { status: 200, body: { ok: true, tickets: [TICKET], dropped: [{ key: 't2', reason: 'unknown_area', paths: ['src/nope.js'] }] } };
      case 'POST /api/concord-code/requests/:id/start': return { status: 200, body: { ok: true, opened: [TICKET.id], failed: [] } };
      case 'GET /api/concord-code/requests/:id/tickets': return { status: 200, body: { ok: true, tickets: [{ id: TICKET.id }] } };
      case 'GET /api/concord-code/tickets/:tid/events': return { status: 200, body: { ok: true, events: [{ seq: 1, kind: 'opened', data: { title: 'Cart total uses qty', status: 'OPEN', tier: 'MID', root_cause_group: 'cart' } }] } };
      default: return { status: 404, body: { ok: false, error: 'not_found' } };
    }
  };
  return { send, calls };
}

describe('pipelineApi', () => {
  it('plans against the project files and returns the server preview', async () => {
    const { send, calls } = fakeServer();
    const r = await planForProject({ projectId: 'proj_1', request: 'Fix the cart', paths: ['src/cart.js', 'README.md'] }, send);
    expect(r.requestId).toBe('ccr_1');
    expect(r.plan).toEqual({ ok: true, tickets: [TICKET], dropped: [{ key: 't2', reason: 'unknown_area', paths: ['src/nope.js'] }] });
    expect(calls[0].body).toEqual({ repoKind: 'concord', repoRef: 'proj_1', request: 'Fix the cart' });
    expect(calls[1].body).toEqual({ files: [{ path: 'src/cart.js' }, { path: 'README.md' }] });
  });
  it('reports the server reasons, never a made-up plan', async () => {
    const off = fakeServer({ 'POST /api/concord-code/requests/:id/plan': () => ({ status: 409, body: { ok: false, error: 'planner_off' } }) });
    expect((await planForProject({ projectId: 'p', request: 'x', paths: ['a.js'] }, off.send)).plan).toEqual({ ok: false, reason: 'planner_disabled' });
    const bad = fakeServer({ 'POST /api/concord-code/requests/:id/plan': () => ({ status: 200, body: { ok: false, reason: 'model_error', dropped: [] } }) });
    expect((await planForProject({ projectId: 'p', request: 'x', paths: ['a.js'] }, bad.send)).plan).toEqual({ ok: false, reason: 'model_error', dropped: [] });
    const down = await planForProject({ projectId: 'p', request: 'x', paths: [] }, async () => ({ status: 0, body: null }));
    expect(down).toEqual({ requestId: null, plan: { ok: false, reason: 'unreachable' } });
  });
  it('starts by id and title only, and folds the board from ledger events', async () => {
    const { send, calls } = fakeServer();
    expect(await startTickets('ccr_1', [{ ...TICKET, title: 'Cart total uses qty' }], send)).toEqual({ ok: true, opened: [TICKET.id], imported: null });
    expect(calls[0].body).toEqual({ tickets: [{ id: TICKET.id, title: 'Cart total uses qty' }] });
    const b = await loadBoard('ccr_1', send);
    expect(b).toEqual({ ok: true, tickets: [{ id: TICKET.id, title: 'Cart total uses qty', status: 'OPEN', tier: 'MID', rootCauseGroup: 'cart', batchId: null, held: false, kickback: null }] });
  });
});

describe('PipelinePane flow', () => {
  it('connected: plan → start → the board shows the started ticket from the server', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => res(200, { ok: true, pipeline: true, runner: true })));
    const { send } = fakeServer();
    render(<PipelinePane projectId="proj_1" paths={['src/cart.js']} send={send} />);
    fireEvent.change(await screen.findByLabelText('What should change?'), { target: { value: 'Fix the cart total' } });
    fireEvent.click(screen.getByText('Plan tickets'));
    expect((await screen.findByTestId('pf-plan-dropped')).textContent).toContain('names files that are not in the repo');
    fireEvent.click(screen.getByTestId('pf-start'));
    expect((await screen.findByTestId(`pf-ticket-${TICKET.id}`)).textContent).toContain('Cart total uses qty');
    expect(screen.getByTestId('pf-col-OPEN').textContent).toContain('cart');
    expect(screen.getByTestId('pf-pipeline-flow').textContent).toContain('pending until it runs on your device');
  });
  it('an expired plan says so and starts nothing', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => res(200, { ok: true, pipeline: true, runner: false })));
    const { send } = fakeServer({ 'POST /api/concord-code/requests/:id/start': () => ({ status: 409, body: { ok: false, error: 'plan_expired' } }) });
    render(<PipelinePane projectId="proj_1" paths={['src/cart.js']} send={send} />);
    fireEvent.change(await screen.findByLabelText('What should change?'), { target: { value: 'x' } });
    fireEvent.click(screen.getByText('Plan tickets'));
    fireEvent.click(await screen.findByTestId('pf-start'));
    expect((await screen.findByTestId('pf-flow-note')).textContent).toContain('That plan expired');
    expect(screen.queryByTestId('pf-board')).toBeNull();
  });
  it('turned off: no composer, no board', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => res(200, { ok: true, pipeline: false, runner: false, reason: 'off' })));
    render(<PipelinePane projectId="proj_1" paths={['a.js']} />);
    await screen.findByTestId('pf-pipeline-unavailable');
    await waitFor(() => expect(screen.queryByTestId('pf-pipeline-flow')).toBeNull());
  });
});
