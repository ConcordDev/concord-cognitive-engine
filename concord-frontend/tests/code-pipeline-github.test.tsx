import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { listRepos, repoTree, openIssues, requestFromIssue, githubRepoRef } from '@/components/code/pipeline/githubSource';
import type { Send } from '@/components/code/pipeline/pipelineApi';
import PipelinePane from '@/components/code/pipeline/PipelinePane';

/**
 * GitHub as a Fix pipeline source. `send` answers like /api/lens/run over the
 * real GitHub connector macros (server/domains/github.js), then like the
 * request routes. What this pins: lists are GitHub's answer, a missing token is
 * said plainly, and a GitHub request is planned against the repo's own tree.
 */
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const REPOS = [{ id: 1, fullName: 'acme/shop', name: 'shop', private: true, description: 'store', openIssues: 1, url: 'u' }];
const TREE = { ref: 'main', sha: 'f'.repeat(40), truncated: false, tree: [{ path: 'src', type: 'tree' }, { path: 'src/total.js', type: 'blob' }, { path: 'README.md', type: 'blob' }] };
const ISSUES = [{ number: 7, title: 'Total ignores qty', state: 'open', body: 'qty=3 shows the price once', url: 'i7' }];

type Reply = { status: number; body: Record<string, unknown> | null };
const wrap = (result: unknown): Reply => ({ status: 200, body: { ok: true, result: { ok: true, result } } });

function fake(over: Partial<Record<string, Reply>> = {}) {
  const calls: { method: string; url: string; body: unknown }[] = [];
  const send: Send = async (method, url, body) => {
    calls.push({ method, url, body });
    if (url === '/api/lens/run') {
      const a = (body as { action: string }).action;
      if (over[a]) return over[a]!;
      if (a === 'repos') return wrap({ repos: REPOS });
      if (a === 'repo-tree') return wrap(TREE);
      if (a === 'issues') return wrap({ issues: ISSUES });
    }
    if (url === '/api/concord-code/requests') return { status: 200, body: { ok: true, request: { id: 'R1' } } };
    if (url === '/api/concord-code/requests/R1/start') return { status: 200, body: { ok: true, opened: ['T1'] } };
    if (url === '/api/concord-code/requests/R1/tickets') return { status: 200, body: { ok: true, tickets: [{ id: 'T1' }] } };
    if (url === '/api/concord-code/tickets/T1/events') return { status: 200, body: { ok: true, events: [{ seq: 1, kind: 'opened', data: { title: 'Multiply by qty', status: 'OPEN' } }] } };
    if (url === '/api/concord-code/requests/R1/plan') return { status: 200, body: { ok: true, tickets: [{ id: 'T1', key: 'a', title: 'Multiply by qty', suspected_area: ['src/total.js'] }], dropped: [] } };
    return { status: 404, body: null };
  };
  return { send, calls };
}

describe('githubSource', () => {
  it('reads repos, the blob paths of the tree and open issues, wrapped once or twice', async () => {
    const { send } = fake();
    expect(await listRepos(send)).toEqual({ ok: true, value: [{ fullName: 'acme/shop', private: true, description: 'store', openIssues: 1 }] });
    expect(await repoTree('acme/shop', send)).toEqual({ ok: true, value: { ref: 'main', sha: 'f'.repeat(40), truncated: false, paths: ['src/total.js', 'README.md'] } });
    const once = fake({ issues: { status: 200, body: { ok: true, result: { issues: ISSUES } } } });
    expect(await openIssues('acme/shop', once.send)).toEqual({ ok: true, value: [{ number: 7, title: 'Total ignores qty', body: 'qty=3 shows the price once', url: 'i7' }] });
  });
  it('a missing token is its reason, never an empty list', async () => {
    const { send } = fake({ repos: { status: 200, body: { ok: true, result: { ok: false, reason: 'no_token', error: 'no_token' } } } });
    expect(await listRepos(send)).toEqual({ ok: false, error: 'no_token' });
    expect(await listRepos(async () => ({ status: 0, body: null }))).toEqual({ ok: false, error: 'unreachable' });
  });
  it('the request ref names the repo, branch and tree sha; an issue becomes the request', () => {
    expect(githubRepoRef('acme/shop', { ref: 'main', sha: 'abc', truncated: false, paths: [] })).toBe('acme/shop@main tree:abc');
    expect(requestFromIssue('acme/shop', { number: 7, title: 'T', body: 'B', url: '' })).toBe('T (acme/shop#7)\n\nB');
  });
});

describe('PipelinePane with GitHub', () => {
  const connected = () => vi.stubGlobal('fetch', vi.fn(async () => ({ status: 200, ok: true, json: async () => ({ ok: true, pipeline: true, runner: true }) }) as Response));

  it('plans a GitHub request against the repo tree, starting from a picked issue', async () => {
    connected();
    const { send, calls } = fake();
    render(<PipelinePane send={send} />);
    expect((await screen.findByTestId('pf-composer-disabled')).textContent).toContain('pick a GitHub repo');
    fireEvent.click(screen.getByText('Load my GitHub repos'));
    fireEvent.change(await screen.findByLabelText('GitHub repo'), { target: { value: 'acme/shop' } });
    expect((await screen.findByTestId('pf-github-tree')).textContent).toContain('2 files at main');
    fireEvent.change(await screen.findByLabelText('Open issue'), { target: { value: '7' } });
    const box = await screen.findByLabelText('What should change?') as HTMLTextAreaElement;
    expect(box.value).toBe('Total ignores qty (acme/shop#7)\n\nqty=3 shows the price once');
    expect(screen.queryByTestId('pf-composer-disabled')).toBeNull();
    fireEvent.click(screen.getByText('Plan tickets'));
    await screen.findByTestId('pf-plan-tickets');
    const req = calls.find((c) => c.url === '/api/concord-code/requests')!;
    expect(req.body).toEqual({ repoKind: 'github', repoRef: `acme/shop@main tree:${'f'.repeat(40)}`, request: box.value });
    expect(calls.find((c) => c.url.endsWith('/plan'))!.body).toEqual({ files: [{ path: 'src/total.js' }, { path: 'README.md' }] });
    expect(calls.filter((c) => c.url === '/api/lens/run').every((c) => ['repos', 'repo-tree', 'issues'].includes((c.body as { action: string }).action))).toBe(true);
  });
  it('without a GitHub token says so and nothing can be planned', async () => {
    connected();
    const { send } = fake({ repos: { status: 200, body: { ok: true, result: { ok: false, reason: 'no_token' } } } });
    render(<PipelinePane send={send} />);
    fireEvent.click(await screen.findByText('Load my GitHub repos'));
    expect((await screen.findByTestId('pf-github-error')).textContent).toContain('GitHub is not connected to your account.');
    expect(screen.getByText('Connect GitHub')).toBeTruthy();
    expect(screen.queryByLabelText('GitHub repo')).toBeNull();
    expect((screen.getByText('Plan tickets') as HTMLButtonElement).disabled).toBe(true);
  });
  it('GitHub tickets get no pin control (pins read a Concord project); project tickets do', async () => {
    connected();
    const { send } = fake();
    const { unmount } = render(<PipelinePane send={send} projectId="P1" paths={['src/total.js']} />);
    fireEvent.click(await screen.findByLabelText(/A GitHub repo/));
    fireEvent.click(screen.getByText('Load my GitHub repos'));
    fireEvent.change(await screen.findByLabelText('GitHub repo'), { target: { value: 'acme/shop' } });
    await screen.findByTestId('pf-github-tree');
    fireEvent.change(screen.getByLabelText('What should change?'), { target: { value: 'fix total' } });
    fireEvent.click(screen.getByText('Plan tickets'));
    fireEvent.click(await screen.findByTestId('pf-start'));
    await screen.findByTestId('pf-ticket-T1');
    expect(screen.queryByText('Run pin on this device')).toBeNull();
    expect(screen.getByText(/Pins run on Concord projects only/)).toBeTruthy();
    unmount();

    render(<PipelinePane send={send} projectId="P1" paths={['src/total.js']} />);
    fireEvent.change(await screen.findByLabelText('What should change?'), { target: { value: 'fix total' } });
    fireEvent.click(screen.getByText('Plan tickets'));
    fireEvent.click(await screen.findByTestId('pf-start'));
    await screen.findByTestId('pf-ticket-T1');
    expect(screen.getByText('Run pin on this device')).toBeTruthy();
  });

  it('with a project open, plans against the project by default', async () => {
    connected();
    const { send, calls } = fake();
    render(<PipelinePane send={send} projectId="P1" paths={['src/a.js']} />);
    fireEvent.change(await screen.findByLabelText('What should change?'), { target: { value: 'fix a' } });
    fireEvent.click(screen.getByText('Plan tickets'));
    await screen.findByTestId('pf-plan-tickets');
    expect(calls.find((c) => c.url === '/api/concord-code/requests')!.body).toEqual({ repoKind: 'concord', repoRef: 'P1', request: 'fix a' });
    expect(calls.some((c) => c.url === '/api/lens/run')).toBe(false);
  });
});
