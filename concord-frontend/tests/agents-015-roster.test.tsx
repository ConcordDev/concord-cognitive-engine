/**
 * FIX-agents-015 leg 1: the Roster reads the lens-data agent store — the same
 * store Fleet reads — so the two surfaces agree. Pin: with two Fleet agents
 * in the lens-data bag (one enabled), the Roster shows Total 2, Active 1,
 * Idle 1 and both rows; with an empty bag it shows 'No agents yet'. Spawn
 * writes a research-agent record into the same store; tick runs the domain's
 * real executeRun loop and records the run. Fails on the pre-fix build, where
 * the Roster read /api/agents (personas store) and showed 0/0/'No agents yet'
 * while Fleet showed the deployed agents.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('lucide-react', () => ({
  Bot: () => <span />, Loader2: () => <span />, Play: () => <span />,
  Search: () => <span />, Plus: () => <span />, Activity: () => <span />,
}));
vi.mock('@/components/dtu/SaveAsDtuButton', () => ({ SaveAsDtuButton: () => null }));

const createMock = vi.fn(async () => ({ ok: true }));
const updateMock = vi.fn(async () => ({ ok: true }));
const lensRunMock = vi.fn(async () => ({
  data: {
    ok: true,
    result: { run: { status: 'completed', stepCount: 2, totalTokens: 10, totalLatencyMs: 2000, stoppedReason: null } },
  },
}));
let bagItems: Array<Record<string, unknown>> = [];
vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({
    items: bagItems,
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
    create: createMock,
    update: updateMock,
    remove: vi.fn(),
  }),
}));
vi.mock('@/lib/api/client', () => ({ lensRun: (...args: unknown[]) => lensRunMock(...args) }));

import { AgentRoster } from '@/components/agents/AgentRoster';

function renderRoster() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <AgentRoster />
    </QueryClientProvider>,
  );
}

const fleetAgents = [
  {
    id: 'agent-scout-1',
    title: 'Scout',
    data: { name: 'Scout', type: 'research', status: 'idle', enabled: true, tickCount: 3, successRate: 80, avgLatency: 1.2, createdAt: '2026-12-07T08:00:00.000Z', goals: ['Survey the field'], tools: [], logs: [] },
  },
  {
    id: 'agent-dormant-2',
    title: 'Sleeper',
    data: { name: 'Sleeper', type: 'general', status: 'dormant', enabled: false, tickCount: 0, successRate: 0, avgLatency: 0, createdAt: '2026-12-07T08:00:00.000Z', goals: [], tools: [], logs: [] },
  },
];

describe('AgentRoster reads the lens-data store (FIX-agents-015 leg 1)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    bagItems = fleetAgents;
  });

  it('shows the Fleet agents with Total/Active/Idle derived from the same rows', async () => {
    renderRoster();
    expect(await screen.findByText('Scout')).toBeTruthy();
    expect(screen.getByText('Sleeper')).toBeTruthy();
    expect(screen.queryByText('No agents yet. Spawn a research agent above.')).toBeNull();
    const cells = screen.getAllByText('2');
    expect(cells.length).toBeGreaterThanOrEqual(1);
    // Total cell shows 2, Active cell shows 1, Idle cell shows 1.
    expect(screen.getByText('Total').parentElement?.textContent).toContain('2');
    expect(screen.getByText('Active').parentElement?.textContent).toContain('1');
    expect(screen.getByText('Idle').parentElement?.textContent).toContain('1');
  });

  it('shows the empty state when the bag is empty', async () => {
    bagItems = [];
    renderRoster();
    expect(await screen.findByText('No agents yet. Spawn a research agent above.')).toBeTruthy();
    expect(screen.getByText('Total').parentElement?.textContent).toContain('0');
  });

  it('spawn writes a research-agent record into the lens-data store', async () => {
    renderRoster();
    fireEvent.change(screen.getByPlaceholderText('Spawn research agent for topic…'), { target: { value: 'harbor tides' } });
    fireEvent.click(screen.getByText('Spawn research'));
    await waitFor(() => expect(createMock).toHaveBeenCalledTimes(1));
    const input = createMock.mock.calls[0][0] as { title: string; data: Record<string, unknown> };
    expect(input.title).toContain('harbor tides');
    expect(input.data.type).toBe('research');
    expect(input.data.goals).toEqual(['harbor tides']);
    expect(input.data.status).toBe('dormant');
  });

  it('tick runs executeRun for the lens-data agent and records the run', async () => {
    renderRoster();
    const tickButtons = await screen.findAllByText('tick');
    fireEvent.click(tickButtons[0]);
    await waitFor(() => expect(lensRunMock).toHaveBeenCalled());
    expect(lensRunMock).toHaveBeenCalledWith(
      'agents',
      'executeRun',
      expect.objectContaining({ agentId: 'agent-scout-1', maxSteps: 5 }),
    );
    await waitFor(() => expect(updateMock).toHaveBeenCalled());
    const finalUpdate = updateMock.mock.calls[updateMock.mock.calls.length - 1];
    expect(finalUpdate[0]).toBe('agent-scout-1');
    expect((finalUpdate[1] as { data: Record<string, unknown> }).data.tickCount).toBe(4);
    expect((finalUpdate[1] as { data: Record<string, unknown> }).data.status).toBe('idle');
  });
});
