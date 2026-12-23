/**
 * OpsTelemetryConsole — what an operator can DO, view by view.
 * The page's loading / empty / error states live in ops-telemetry-lens-states.
 * Here: each mission button posts the request it promises, a refusal is shown,
 * and the overview adds up the numbers the server returned.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';

const lensRun = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ lensRun }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/hooks/useSmartPolling', () => ({ useSmartPolling: () => {} }));
vi.mock('@/components/admin/LivenessPanel', () => ({ LivenessPanel: () => null }));
vi.mock('@/components/ops-telemetry/AiAllowancePanel', () => ({
  AiAllowancePanel: () => <div data-testid="ai-allowance" />,
}));

import { OpsTelemetryConsole } from '@/components/ops-telemetry/OpsTelemetryConsole';

type Call = { url: string; method: string; body: unknown };
let calls: Call[] = [];
let post: Record<string, unknown> = {};

const MISSION = {
  id: 'm-1', title: 'Fleet check', template: 'fleet_health', source: 'operator',
  status: 'running', current_step: 1, total_steps: 4, updated_at: 1,
};

const GET: Record<string, unknown> = {
  '/api/admin/heartbeat-stats': { ok: true, modules: [] },
  '/api/runtime/missions?limit=12': {
    ok: true, missions: [MISSION], overview: { ok: true, active: 1, byStatus: { completed: 7, failed: 2 }, templates: ['a', 'b', 'c'] },
  },
  '/api/runtime/supervisor': { ok: true, overall: 'healthy', activeMissions: 1, subsystems: {} },
  '/api/runtime/tier': { ok: true, tier: { coding_loops_run: 5, marathons_spawned: 6 } },
  '/api/runtime/marathon-links?limit=8': { ok: true, links: [{ mission_id: 'm-9', marathon_id: 'x', mission_title: 'Long haul', marathon_status: 'paused' }] },
  '/api/runtime/benchmark/runs?limit=5': { ok: true, runs: [{ id: 'bench-000001-tail', status: 'passed' }] },
  '/api/runtime/dila/supervisor-tree': { ok: true, nodeCount: 3, roots: [{ id: 'r', label: 'root', node_kind: 'root', status: 'ok', children: [{ id: 'c', label: 'Watcher', node_kind: 'leaf', status: 'ok' }] }] },
  '/api/runtime/dila/recovery': { ok: true, stats: { total: 4, success_rate: 0.75 }, recent: [{ mission_id: 'm', failure_kind: 'timeout', recovery_action: 'retry', recovery_success: 1 }] },
  '/api/runtime/dila/mission-control': { ok: true, capabilityIndex: { overall: 8.25, target: 11, dimensions: { long_memory: 9.1 } }, causal: { ok: true, total: 12, withLesson: 10 } },
  '/api/runtime/dila/missions/m-1/detail': {
    ok: true, what: { status: 'running', currentStep: 1, totalSteps: 4 },
    tools: [{ tool: 'dtu.search', status: 'ok', durationMs: 31 }], memory: [{ lesson: 'check the queue first' }],
  },
};

beforeEach(() => {
  calls = [];
  post = {};
  lensRun.mockReset();
  lensRun.mockResolvedValue({ data: { ok: false, result: null, error: 'offline' } });
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method || 'GET';
    calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : null });
    const body = method === 'POST' ? (post[url] ?? { ok: true }) : (GET[url] ?? { ok: false });
    if (body instanceof Error) throw body;
    return { ok: true, status: 200, json: async () => body } as Response;
  }));
});
afterEach(() => { vi.unstubAllGlobals(); });

const posts = () => calls.filter((c) => c.method === 'POST');

async function openMissions() {
  render(<OpsTelemetryConsole view="missions" />);
  await screen.findByText('Fleet check');
}

describe('missions view', () => {
  it('shows the counts, links, tree and recovery the server returned', async () => {
    await openMissions();
    expect(screen.getByText('1/4')).toBeInTheDocument();
    expect(screen.getByText('8.3')).toBeInTheDocument();
    expect(screen.getByText('long memory 9.1')).toBeInTheDocument();
    expect(screen.getByText('Long haul')).toBeInTheDocument();
    expect(screen.getByText(/latest benchmark: passed \(bench-000001\)/)).toBeInTheDocument();
    expect(screen.getByText('3 nodes')).toBeInTheDocument();
    expect(screen.getByText(/4 events\s*· 75% success/)).toBeInTheDocument();
    expect(screen.getByText('timeout → retry')).toBeInTheDocument();
  });

  it.each([
    ['spawn fleet health', '/api/runtime/missions', { template: 'fleet_health', source: 'operator' }],
    ['coding loop', '/api/runtime/missions', { goal: expect.any(String), source: 'operator' }],
    ['parallel audit', '/api/runtime/missions', { goal: expect.any(String), source: 'operator', decomposeParallel: true }],
    ['marathon delegate', '/api/runtime/missions', { template: 'marathon_delegate', source: 'operator', goal: expect.any(String) }],
    ['run benchmark', '/api/runtime/benchmark/run', {}],
    ['DilaBench full', '/api/runtime/benchmark/run', { suite: 'dila_full' }],
    ['Dila kickoff', '/api/runtime/dila/kickoff', { goal: expect.any(String), loopPhases: 4 }],
    ['workspace audit', '/api/runtime/dila/workspace-audit', {}],
    ['7-day soak', '/api/runtime/dila/soak', { days: 7, ticksPerDay: 3 }],
    ['Ouroboros gate', '/api/runtime/dila/improvements/process', { suite: 'dila_core' }],
  ])('"%s" posts its own request, once, and shows a refusal', async (label, url, body) => {
    post[url] = { ok: false, reason: 'refused by the runtime' };
    await openMissions();
    fireEvent.click(screen.getByRole('button', { name: label }));
    expect(await screen.findByText('refused by the runtime')).toBeInTheDocument();
    expect(posts()).toEqual([{ url, method: 'POST', body }]);
    await waitFor(() => expect(screen.getByRole('button', { name: label })).toBeEnabled());
  });

  it('shows a network failure instead of swallowing it', async () => {
    post['/api/runtime/dila/kickoff'] = new Error('connection lost');
    await openMissions();
    fireEvent.click(screen.getByRole('button', { name: 'Dila kickoff' }));
    expect(await screen.findByText('connection lost')).toBeInTheDocument();
  });

  it('shows what the audit and the soak found', async () => {
    post['/api/runtime/dila/workspace-audit'] = { ok: true, summary: { envKeyCount: 9, connectors: ['a', 'b'], dataSources: [{ id: 'notes', kind: 'dir', fileCount: 3 }, { id: 'empty', kind: 'dir', fileCount: 0 }] } };
    post['/api/runtime/dila/soak'] = { ok: true, summary: { pass: false, daysSimulated: 7, coherentDays: 6 } };
    await openMissions();
    fireEvent.click(screen.getByRole('button', { name: 'workspace audit' }));
    expect(await screen.findByText('9 env keys · 2 connectors')).toBeInTheDocument();
    expect(screen.getByText('sources: notes')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: '7-day soak' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: '7-day soak' }));
    expect(await screen.findByText(/6\/7 days coherent\s*✗/)).toBeInTheDocument();
  });

  it('opens and hides one mission, and advances it by one step', async () => {
    await openMissions();
    fireEvent.click(screen.getByRole('button', { name: 'detail' }));
    expect(await screen.findByText('dtu.search')).toBeInTheDocument();
    expect(screen.getByText('lesson: check the queue first')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'hide' }));
    await waitFor(() => expect(screen.queryByText('dtu.search')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'tick' }));
    await waitFor(() => expect(posts().map((c) => c.url)).toEqual(['/api/runtime/missions/m-1/tick']));
  });
});

describe('overview and brains', () => {
  it('lists the mesh peers and reports the real inbox result', async () => {
    lensRun.mockImplementation(async (domain: string, name: string) => {
      if (name === 'overview') return { data: { ok: true, result: { ok: true, worlds: [
        { worldId: 'a', name: 'A', activeUsers: 11, factionCount: 2, realmCount: 1, districtCount: 1, stuckFactionSchedulers: 0 },
        { worldId: 'b', name: 'B', activeUsers: 22, factionCount: 2, realmCount: 1, districtCount: 1, stuckFactionSchedulers: 0 },
      ] } } };
      if (domain === 'fedmesh' && name === 'peers') return { data: { ok: true, result: { ok: true, peers: [
        { peerId: 'peer-one', url: 'https://one.example', brainUrl: null, capabilities: [], revoked: 0 },
      ] } } };
      return { data: { ok: true, result: { ok: true, accepted: 13, rejected: 17 } } };
    });
    render(<OpsTelemetryConsole view="overview" />);
    const mesh = await screen.findByTestId('fedmesh-panel');
    expect(await within(mesh).findByText(/peer-one/)).toBeInTheDocument();
    expect(screen.getByText('33')).toBeInTheDocument();
    fireEvent.click(within(mesh).getByRole('button', { name: /drain inbox now/i }));
    await waitFor(() => expect(mesh).toHaveTextContent(/13/));
    expect(mesh).toHaveTextContent(/17/);
    expect(lensRun).toHaveBeenCalledWith('fedmesh', 'drain', {});
  });

  it('says why the inbox could not be drained', async () => {
    render(<OpsTelemetryConsole view="overview" />);
    const mesh = await screen.findByTestId('fedmesh-panel');
    lensRun.mockResolvedValue({ data: { ok: false, result: null, error: 'inbox locked' } });
    fireEvent.click(within(mesh).getByRole('button', { name: /drain inbox now/i }));
    expect(await within(mesh).findByText(/inbox locked/)).toBeInTheDocument();
  });

  it('puts the AI allowance control on the Brains view only', async () => {
    const { unmount } = render(<OpsTelemetryConsole view="brains" />);
    expect(await screen.findByTestId('ai-allowance')).toBeInTheDocument();
    unmount();
    await openMissions();
    expect(screen.queryByTestId('ai-allowance')).not.toBeInTheDocument();
  });
});
