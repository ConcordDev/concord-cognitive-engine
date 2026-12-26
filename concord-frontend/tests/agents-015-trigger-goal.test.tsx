/**
 * FIX-agents-015 leg 3: a trigger entry shows the goal it was created with.
 * Pin: with a listSchedules round-trip returning an interval trigger whose
 * goal reads 'Summarize new research on X', the Triggers tab shows that goal
 * next to the spec and fire count. Fails on the pre-fix build, where the entry
 * rendered only agent name / spec / fire count / kind tag.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('lucide-react', () => ({
  Play: () => <span />, Loader2: () => <span />, ListTree: () => <span />,
  GitBranch: () => <span />, CalendarClock: () => <span />, MessageSquare: () => <span />,
  Wallet: () => <span />, Package: () => <span />, Plus: () => <span />,
  Trash2: () => <span />, Power: () => <span />, Send: () => <span />,
  RefreshCw: () => <span />, Zap: () => <span />, AlertTriangle: () => <span />,
  Download: () => <span />, ListChecks: () => <span />,
}));
vi.mock('@/components/cockpit/RunCard', () => ({ RunCard: () => null }));
vi.mock('@/components/common/StickyDeleteConfirm', () => ({
  StickyDeleteConfirm: ({ armLabel }: { armLabel: React.ReactNode }) => <button>{armLabel}</button>,
}));
vi.mock('@/components/viz', () => ({
  TreeDiagram: () => null, TreeNode: () => null, TimelineView: () => null,
  TimelineEvent: () => null, ChartKit: () => null,
}));

const schedules = [
  {
    id: 'sched-1', agentId: 'agent-scout-1', agentName: 'Scout', kind: 'interval',
    spec: '900000', goal: 'Summarize new research on X', enabled: true,
    createdAt: '2026-12-07T08:00:00.000Z', lastFiredAt: null, fireCount: 0,
  },
];
let runner: { on: boolean; minIntervalMinutes: number; maxRunsPerDay: number } | undefined;
const lensRunMock = vi.fn(async (_domain: string, action: string) => {
  if (action === 'runtimeOverview') {
    return { data: { ok: true, result: { totalRuns: 0, completed: 0, halted: 0, totalTokensSpent: 0, activeSchedules: 1, totalSchedules: 1, graphCount: 0, budgetedAgents: 0, threadCount: 0, recentRuns: [] } } };
  }
  if (action === 'listSchedules') return { data: { ok: true, result: { schedules, runner } } };
  if (action === 'listRuns') return { data: { ok: true, result: { runs: [] } } };
  if (action === 'listThreads') return { data: { ok: true, result: { threads: [] } } };
  if (action === 'listGraphs') return { data: { ok: true, result: { graphs: [] } } };
  if (action === 'listTemplates') return { data: { ok: true, result: { templates: [] } } };
  if (action === 'listBudgets') return { data: { ok: true, result: { budgets: [] } } };
  if (action === 'listTaskDefinitions') return { data: { ok: true, result: { taskDefinitions: [] } } };
  return { data: { ok: true, result: {} } };
});
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
  api: { get: async () => ({ data: {} }), post: async () => ({ data: {} }) },
}));

import { AgentRuntime } from '@/components/agents/AgentRuntime';

describe('AgentRuntime trigger entries show their goal (FIX-agents-015 leg 3)', () => {
  beforeEach(() => { vi.clearAllMocks(); runner = undefined; });

  it('renders the trigger goal next to the spec and fire count', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <AgentRuntime agents={[{ id: 'agent-scout-1', name: 'Scout', tools: [] }]} />
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByText('Triggers'));
    expect(await screen.findByText('Goal: Summarize new research on X')).toBeTruthy();
    expect(screen.getByText('every 15 minutes · run 0×')).toBeTruthy();
  });

  it('offers only an interval in minutes or hours, says runs are started by hand, and saves milliseconds', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <AgentRuntime agents={[{ id: 'agent-scout-1', name: 'Scout', tools: [] }]} />
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByText('Triggers'));
    expect((await screen.findByTestId('agents-trigger-note')).textContent).toMatch(/isn.t starting these runs on its own on this server yet/);
    for (const k of ['cron', 'webhook', 'event']) expect(screen.queryByRole('button', { name: k })).toBeNull();
    expect(screen.getByRole('button', { name: /Run now/ })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('How often'), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('Unit'), { target: { value: 'minutes' } });
    fireEvent.click(screen.getByText('Create trigger'));
    expect(await screen.findByText('The shortest interval is 15 minutes.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Unit'), { target: { value: 'hours' } });
    fireEvent.change(screen.getByLabelText('How often'), { target: { value: '2' } });
    fireEvent.click(screen.getByText('Create trigger'));
    await vi.waitFor(() => expect(lensRunMock).toHaveBeenCalledWith('agents', 'createSchedule', expect.objectContaining({ kind: 'interval', spec: '7200000' })));
  });

  it('with the runner on, a trigger can be switched to run on its own, and the limits are stated', async () => {
    runner = { on: true, minIntervalMinutes: 15, maxRunsPerDay: 24 };
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <AgentRuntime agents={[{ id: 'agent-scout-1', name: 'Scout', tools: [] }]} />
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByText('Triggers'));
    expect((await screen.findByTestId('agents-trigger-note')).textContent).toMatch(/even with this page closed: at most once every 15 minutes and 24 runs a day/);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Run Scout on its own' }));
    await vi.waitFor(() => expect(lensRunMock).toHaveBeenCalledWith('agents', 'setScheduleAuto', { id: 'sched-1', auto: true }));
  });
});
