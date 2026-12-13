// Behavior test for AgentRuntime's run-history delete (agents-014, Review 5
// SPLIT, dossier 8482): run history had no delete after a completed run,
// while agent / task-definition / trigger deletes all arm "Confirm delete?".
// Pins: a completed run row shows a delete control and a running run row
// shows none; arming the delete shows "Confirm delete run ...?" and makes
// no server call; confirming calls deleteRun and the run leaves the list.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...args: unknown[]) => lensRun(...args) }));
// AgentRuntime pulls in tree/timeline/chart viz components used by other
// tabs (Run Loop / Budgets) — stub them so this file doesn't drag in
// canvas/layout rendering jsdom can't provide.
vi.mock('@/components/viz', () => ({
  TreeDiagram: () => null,
  TimelineView: () => null,
  ChartKit: () => null,
}));

import { AgentRuntime } from '@/components/agents/AgentRuntime';

const EMPTY_OVERVIEW = {
  totalRuns: 0, completed: 0, halted: 0, totalTokensSpent: 0,
  activeSchedules: 0, totalSchedules: 0, graphCount: 0,
  budgetedAgents: 0, threadCount: 0, recentRuns: [],
};

function ok(result: unknown) {
  return Promise.resolve({ data: { ok: true, result } });
}

function run(id: string, goal: string, status: string) {
  return {
    id, agentId: 'ag1', agentName: 'Scout', goal,
    status, stoppedReason: null, steps: [], stepCount: 2,
    totalLatencyMs: 120, totalTokens: 40,
    startedAt: '2026-12-08T00:00:00.000Z', finishedAt: '2026-12-08T00:00:01.000Z',
  };
}

function mockLensRun(runs: unknown[]) {
  lensRun.mockImplementation((_domain: string, action: string) => {
    switch (action) {
      case 'runtimeOverview': return ok(EMPTY_OVERVIEW);
      case 'listRuns': return ok({ runs, total: runs.length });
      case 'deleteRun': return ok({ deleted: true });
      default: return ok({});
    }
  });
}

describe('AgentRuntime — run history delete', () => {
  beforeEach(() => { lensRun.mockReset(); });

  it('shows a delete control for a completed run and none for a running run', async () => {
    mockLensRun([run('run-done', 'Summarize research', 'completed'), run('run-live', 'Watch the inbox', 'running')]);
    render(<AgentRuntime agents={[]} />);
    expect(await screen.findByText('Scout: Summarize research')).toBeInTheDocument();
    expect(screen.getByText('Scout: Watch the inbox')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete run Scout: Summarize research' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete run Scout: Watch the inbox' })).toBeNull();
  });

  it('arming the delete shows "Confirm delete run ...?" and makes no server call', async () => {
    mockLensRun([run('run-done', 'Summarize research', 'completed')]);
    render(<AgentRuntime agents={[]} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete run Scout: Summarize research' }));
    expect(await screen.findByRole('button', { name: 'Confirm delete run Scout: Summarize research' })).toBeInTheDocument();
    expect(lensRun).not.toHaveBeenCalledWith('agents', 'deleteRun', expect.anything());
  });

  it('confirming calls deleteRun and the run leaves the list', async () => {
    mockLensRun([run('run-done', 'Summarize research', 'completed')]);
    render(<AgentRuntime agents={[]} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete run Scout: Summarize research' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm delete run Scout: Summarize research' }));
    await waitFor(() => expect(lensRun).toHaveBeenCalledWith('agents', 'deleteRun', { runId: 'run-done' }));
    await waitFor(() => expect(screen.queryByText('Scout: Summarize research')).not.toBeInTheDocument());
  });
});
