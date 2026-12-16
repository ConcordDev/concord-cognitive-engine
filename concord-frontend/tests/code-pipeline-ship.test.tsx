import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import type { Send } from '@/components/code/pipeline/pipelineApi';
import { applyTicket, proposePush, approvePush, projectRemote } from '@/components/code/pipeline/shipApi';
import { foldBoard, type TicketEvent } from '@/components/code/pipeline/board';
import { TicketBoard } from '@/components/code/pipeline/TicketBoard';
import PipelinePane from '@/components/code/pipeline/PipelinePane';

/**
 * Shipping a verified ticket: commit to the project, or propose a GitHub branch
 * and push only on approval. `send` answers like server/routes/concord-code.js.
 * What this pins: controls show only on a VERIFIED ticket with a receipt,
 * proposing is not pushing, and every refusal is said with its reason.
 */
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const VERIFIED: TicketEvent[] = [
  { ticketId: 'T1', seq: 1, kind: 'opened', data: { title: 'Total ignores qty', status: 'OPEN' } },
  { ticketId: 'T1', seq: 2, kind: 'receipt', data: { status: 'VERIFIED', verification: 'DEVICE_EXECUTED', receipt_id: 'd'.repeat(64) } },
];
const PROPOSED = { proposal_id: 'P9', repo: 'acme/shop', base: 'main', branch: 'concord-code/t1', paths: ['src/total.js', 'src/total.pin.test.js'], receipt_id: 'd' };

function server(over: Partial<Record<string, { status: number; body: Record<string, unknown> }>> = {}) {
  const calls: { url: string; body: unknown }[] = [];
  const send: Send = async (_m, url, body) => {
    calls.push({ url, body });
    const k = url.split('/').pop()!;
    if (over[k]) return over[k]!;
    if (k === 'apply') return { status: 200, body: { ok: true, applied: { commit_id: 'c1', number: 2, paths: ['src/total.js', 'src/total.pin.test.js'] } } };
    if (k === 'push-proposal') return { status: 200, body: { ok: true, proposal: { id: 'P9', status: 'pending' }, proposed: PROPOSED } };
    if (k === 'push-approve') return { status: 200, body: { ok: true, push: { proposal_id: 'P9', repo: 'acme/shop', branch: 'concord-code/t1', ok: true, committed: [{ path: 'src/total.js', commit_sha: 'x', url: 'https://github.com/acme/shop/blob/concord-code/t1/src/total.js' }], conflicts: [], failed: [] } } };
    return { status: 404, body: null };
  };
  return { send, calls };
}

describe('shipApi', () => {
  it('reads the server answers; a refusal is its reason and paths', async () => {
    const { send, calls } = server();
    expect(await applyTicket({ ticketId: 'T1', projectId: 'P1' }, send)).toEqual({ ok: true, value: { commitId: 'c1', paths: ['src/total.js', 'src/total.pin.test.js'] } });
    expect(calls[0]).toEqual({ url: '/api/concord-code/tickets/T1/apply', body: { projectId: 'P1' } });
    expect(await proposePush({ ticketId: 'T1', projectId: 'P1' }, send)).toEqual({ ok: true, value: { proposalId: 'P9', repo: 'acme/shop', base: 'main', branch: 'concord-code/t1', paths: PROPOSED.paths, pullRequest: null } });
    const changed = server({ apply: { status: 409, body: { ok: false, error: 'changed_since_verified', paths: ['src/total.js'] } } });
    expect(await applyTicket({ ticketId: 'T1', projectId: 'P1' }, changed.send)).toEqual({ ok: false, error: 'changed_since_verified', paths: ['src/total.js'] });
    const conflict = server({ 'push-approve': { status: 409, body: { ok: false, push: { ok: false, error: null, committed: [], conflicts: ['src/total.js'], failed: [] } } } });
    expect(await approvePush({ ticketId: 'T1', proposalId: 'P9' }, conflict.send)).toEqual({ ok: false, error: 'conflict', paths: ['src/total.js'] });
    expect(await applyTicket({ ticketId: 'T1', projectId: 'P1' }, async () => ({ status: 0, body: null }))).toEqual({ ok: false, error: 'unreachable' });
  });
  it('a project is pushable only when the code lens says it has a GitHub remote', async () => {
    const lens = (result: unknown): Send => async () => ({ status: 200, body: { ok: true, result: { ok: true, result } } });
    expect(await projectRemote('P1', lens({ hasRemote: true, remote: { provider: 'github', owner: 'acme', repo: 'shop' } }))).toEqual({ repo: 'acme/shop' });
    expect(await projectRemote('P1', lens({ hasRemote: false, remote: null }))).toBeNull();
  });
});

describe('board fold', () => {
  it('records applied and the last push step from server events', () => {
    const [t] = foldBoard([...VERIFIED,
      { ticketId: 'T1', seq: 3, kind: 'applied', data: { applied: { commit_id: 'c1', paths: ['a'] } } },
      { ticketId: 'T1', seq: 4, kind: 'push_proposed', data: { push_proposed: PROPOSED } },
      { ticketId: 'T1', seq: 5, kind: 'push_failed', data: { push: { repo: 'acme/shop', branch: 'concord-code/t1', error: 'no_token' } } }]);
    expect(t.status).toBe('VERIFIED');
    expect(t.applied).toEqual({ commitId: 'c1', paths: ['a'] });
    expect(t.push).toEqual({ state: 'failed', repo: 'acme/shop', branch: 'concord-code/t1', error: 'no_token' });
  });
});

describe('VerifiedActions on the board', () => {
  const handlers = (send: Send) => ({
    onApply: (id: string) => applyTicket({ ticketId: id, projectId: 'P1' }, send),
    onPropose: (id: string) => proposePush({ ticketId: id, projectId: 'P1' }, send),
    onApprove: (id: string, p: string) => approvePush({ ticketId: id, proposalId: p }, send),
  });

  it('only a VERIFIED ticket with a receipt gets ship controls, and only when handlers are given', () => {
    const { send } = server();
    const open = foldBoard([VERIFIED[0]]);
    const { unmount } = render(<TicketBoard tickets={open} ship={handlers(send)} />);
    expect(screen.queryByTestId('pf-ship-T1')).toBeNull();
    unmount();
    const { unmount: u2 } = render(<TicketBoard tickets={foldBoard(VERIFIED)} />);
    expect(screen.queryByTestId('pf-ship-T1')).toBeNull();
    u2();
    render(<TicketBoard tickets={foldBoard(VERIFIED)} ship={{ onApply: handlers(send).onApply }} />);
    expect(screen.getByText('Commit the verified fix to the project')).toBeTruthy();
    expect(screen.queryByText('Propose a push to GitHub')).toBeNull();
  });

  it('commit says what went in; a refusal says why', async () => {
    const ok = server();
    const { unmount } = render(<TicketBoard tickets={foldBoard(VERIFIED)} ship={handlers(ok.send)} />);
    fireEvent.click(screen.getByText('Commit the verified fix to the project'));
    expect((await screen.findByTestId('pf-ship-msg-T1')).textContent).toBe('Committed src/total.js, src/total.pin.test.js to the project.');
    unmount();
    const bad = server({ apply: { status: 409, body: { ok: false, error: 'changed_since_verified', paths: ['src/total.js'] } } });
    render(<TicketBoard tickets={foldBoard(VERIFIED)} ship={handlers(bad.send)} />);
    fireEvent.click(screen.getByText('Commit the verified fix to the project'));
    expect((await screen.findByTestId('pf-ship-msg-T1')).textContent).toBe('These files changed after the pin held. Run the pin on the fix again first. (src/total.js)');
  });

  it('proposing shows the branch and sends nothing to GitHub; approval pushes', async () => {
    const { send, calls } = server();
    render(<TicketBoard tickets={foldBoard(VERIFIED)} ship={handlers(send)} />);
    fireEvent.click(screen.getByText('Propose a push to GitHub'));
    const p = await screen.findByTestId('pf-proposal-T1');
    expect(p.textContent).toContain('New branch concord-code/t1 on acme/shop, from main.');
    expect(p.textContent).toContain('Nothing has been sent yet.');
    expect(calls.map((c) => c.url.split('/').pop())).toEqual(['push-proposal']);
    fireEvent.click(screen.getByText('Approve and push'));
    const done = await screen.findByTestId('pf-pushed-T1');
    expect(done.textContent).toContain('Pushed to concord-code/t1');
    expect(calls.map((c) => c.url.split('/').pop())).toEqual(['push-proposal', 'push-approve']);
    expect(calls[1].body).toEqual({ proposalId: 'P9' });
  });

  it('a GitHub conflict is said; nothing is shown as pushed', async () => {
    const { send } = server({ 'push-approve': { status: 409, body: { ok: false, push: { ok: false, error: null, committed: [], conflicts: ['src/total.js'], failed: [] } } } });
    render(<TicketBoard tickets={foldBoard(VERIFIED)} ship={handlers(send)} />);
    fireEvent.click(screen.getByText('Propose a push to GitHub'));
    fireEvent.click(await screen.findByText('Approve and push'));
    expect((await screen.findByTestId('pf-ship-msg-T1')).textContent).toBe('GitHub changed these files since your pull. Nothing was pushed. (src/total.js)');
    expect(screen.queryByTestId('pf-pushed-T1')).toBeNull();
  });
});

describe('PipelinePane ship wiring', () => {
  const paneSend = (hasRemote: boolean) => {
    const base = server();
    const calls = base.calls;
    const send: Send = async (m, url, body) => {
      if (url === '/api/lens/run') { calls.push({ url, body }); return { status: 200, body: { ok: true, result: { ok: true, result: { hasRemote, remote: hasRemote ? { provider: 'github', owner: 'acme', repo: 'shop' } : null } } } }; }
      if (url === '/api/concord-code/requests') return { status: 200, body: { ok: true, request: { id: 'R1' } } };
      if (url === '/api/concord-code/requests/R1/plan') return { status: 200, body: { ok: true, tickets: [{ id: 'T1', key: 'a', title: 'Total ignores qty' }], dropped: [] } };
      if (url === '/api/concord-code/requests/R1/start') return { status: 200, body: { ok: true, opened: ['T1'] } };
      if (url === '/api/concord-code/requests/R1/tickets') return { status: 200, body: { ok: true, tickets: [{ id: 'T1' }] } };
      if (url === '/api/concord-code/tickets/T1/events') return { status: 200, body: { ok: true, events: VERIFIED.map(({ seq, kind, data }) => ({ seq, kind, data })) } };
      return base.send(m, url, body);
    };
    return { send, calls };
  };
  const go = async (send: Send) => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ status: 200, ok: true, json: async () => ({ ok: true, pipeline: true, runner: true }) }) as Response));
    render(<PipelinePane send={send} projectId="P1" paths={['src/total.js']} />);
    fireEvent.change(await screen.findByLabelText('What should change?'), { target: { value: 'fix total' } });
    fireEvent.click(screen.getByText('Plan tickets'));
    fireEvent.click(await screen.findByTestId('pf-start'));
    await screen.findByTestId('pf-ship-T1');
  };

  it('a project pulled from GitHub can commit or propose a push, against this project', async () => {
    const { send, calls } = paneSend(true);
    await go(send);
    expect(await screen.findByText('Propose a push to GitHub')).toBeTruthy();
    expect(calls.find((c) => c.url === '/api/lens/run')!.body).toEqual({ domain: 'code', action: 'github-remote-status', input: { projectId: 'P1' } });
    fireEvent.click(screen.getByText('Commit the verified fix to the project'));
    await screen.findByTestId('pf-ship-msg-T1');
    expect(calls.find((c) => c.url.endsWith('/apply'))!.body).toEqual({ projectId: 'P1' });
  });

  it('a project with no GitHub remote can only commit', async () => {
    const { send } = paneSend(false);
    await go(send);
    expect(screen.getByText('Commit the verified fix to the project')).toBeTruthy();
    expect(screen.queryByText('Propose a push to GitHub')).toBeNull();
  });
});
