import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import type { Send } from '@/components/code/pipeline/pipelineApi';
import PipelinePane from '@/components/code/pipeline/PipelinePane';

/**
 * Tickets planned straight from the GitHub repo picker start on a Concord project
 * the server imports the repo into (POST /requests/:id/start answers `imported`).
 * What this pins: the board then works on that project — pins are offered and the
 * pin job names the imported project — and a failed import says why, starts nothing, and offers the one next step.
 */
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const TREE = { ref: 'main', sha: 'f'.repeat(40), truncated: false, tree: [{ path: 'src/total.js', type: 'blob' }, { path: 'src/total.pin.test.js', type: 'blob' }] };
type Reply = { status: number; body: Record<string, unknown> | null };
const wrap = (result: unknown): Reply => ({ status: 200, body: { ok: true, result: { ok: true, result } } });

function fake(start: Reply) {
  const calls: { method: string; url: string; body: unknown }[] = [];
  const send: Send = async (method, url, body) => {
    calls.push({ method, url, body });
    if (url === '/api/lens/run') {
      const a = (body as { action: string }).action;
      if (a === 'repos') return wrap({ repos: [{ fullName: 'acme/shop', private: true }] });
      if (a === 'repo-tree') return wrap(TREE);
      if (a === 'issues') return wrap({ issues: [] });
      if (a === 'git-status') return wrap({ remote: { provider: 'github', owner: 'acme', repo: 'shop' } });
    }
    if (url === '/api/concord-code/requests') return { status: 200, body: { ok: true, request: { id: 'R1' } } };
    if (url === '/api/concord-code/requests/R1/plan') return { status: 200, body: { ok: true, tickets: [{ id: 'T1', key: 'a', title: 'Multiply by qty', suspected_area: ['src/total.js'] }], dropped: [] } };
    if (url === '/api/concord-code/requests/R1/start') return start;
    if (url === '/api/concord-code/requests/R1/tickets') return { status: 200, body: { ok: true, tickets: [{ id: 'T1' }] } };
    if (url === '/api/concord-code/tickets/T1/events') return { status: 200, body: { ok: true, events: [{ seq: 1, kind: 'opened', data: { title: 'Multiply by qty', status: 'OPEN' } }] } };
    return { status: 404, body: null };
  };
  return { send, calls };
}
const connected = () => vi.stubGlobal('fetch', vi.fn(async () => ({ status: 200, ok: true, json: async () => ({ ok: true, pipeline: true, runner: true }) }) as Response));

async function planFromGithub(send: Send) {
  render(<PipelinePane send={send} />);
  fireEvent.click(await screen.findByText('Load my GitHub repos'));
  fireEvent.change(await screen.findByLabelText('GitHub repo'), { target: { value: 'acme/shop' } });
  await screen.findByTestId('pf-github-tree');
  expect(screen.getByText(/Starting the tickets imports this repo into a new Concord project/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText('What should change?'), { target: { value: 'fix total' } });
  fireEvent.click(screen.getByText('Plan tickets'));
  fireEvent.click(await screen.findByTestId('pf-start'));
}

describe('repo picker → imported project', () => {
  it('after the import the board works on the imported project: the pin control is there', async () => {
    connected();
    const { send } = fake({ status: 200, body: { ok: true, opened: ['T1'], failed: [], imported: { from: 'acme/shop@main', files: 2, project: { id: 'P9', name: 'shop' } } } });
    await planFromGithub(send);
    await screen.findByTestId('pf-ticket-T1');
    expect(screen.getByTestId('pf-imported').textContent).toContain('Imported acme/shop@main (2 files) into the project “shop”');
    expect(screen.getByText('Run pin on this device')).toBeTruthy();
    expect(screen.queryByText(/Pins run on Concord projects only/)).toBeNull();
  });

  it('a failed import says why, starts nothing, and offers the one next step', async () => {
    connected();
    const { send, calls } = fake({ status: 409, body: { ok: false, error: 'import_failed', reason: 'auth_expired' } });
    await planFromGithub(send);
    const note = await screen.findByTestId('pf-import-error');
    expect(note.textContent).toContain('The repo could not be imported, so no tickets were started.');
    expect(note.textContent).toContain('expired');
    expect(screen.getByText('Reconnect GitHub')).toBeTruthy();
    expect(screen.queryByTestId('pf-ticket-T1')).toBeNull();
    expect(calls.some((c) => c.url === '/api/concord-code/requests/R1/tickets')).toBe(false);
  });
});
