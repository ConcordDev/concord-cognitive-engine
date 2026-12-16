// FIX-agents-004 — the agent name had no client-side length limit: the
// Create New Agent field accepted 600 characters with Save draft enabled
// and no message; the 120-char guard fired only inside the submit
// handler. The limit now lives in the fields themselves (maxLength) and
// the create form shows the count, matching the handler's own 120.
import { describe, expect, it, vi, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const state = vi.hoisted(() => ({ items: [] as unknown[] }));

vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({
    items: state.items,
    isLoading: false, isError: false, error: null, isSeeding: false,
    refetch: vi.fn(), create: vi.fn(async () => ({})), update: vi.fn(async () => ({})), remove: vi.fn(async () => ({})),
  }),
}));
vi.mock('@/lib/hooks/use-lens-artifacts', () => ({
  useRunArtifact: () => ({ mutateAsync: vi.fn(async () => ({ ok: true, result: {} })) }),
}));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async () => ({ data: { ok: true, result: { taskDefinitions: [] } } })),
}));
vi.mock('@/components/agents/AgentRuntime', () => ({ AgentRuntime: () => null }));
vi.mock('@/components/agents/AgentSelfPanel', () => ({ AgentSelfPanel: () => null }));
vi.mock('framer-motion', () => {
  const cache = new Map<string, React.ComponentType<Record<string, unknown>>>();
  const anyMotion = new Proxy({}, {
    get: (_t, tag: string) => {
      if (!cache.has(tag)) {
        cache.set(tag, (p: Record<string, unknown>) => {
          const { initial, animate, exit, transition, ...rest } = p as Record<string, unknown>;
          void initial; void animate; void exit; void transition;
          const Tag = tag as keyof JSX.IntrinsicElements;
          return <Tag {...(rest as Record<string, unknown>)} />;
        });
      }
      return cache.get(tag);
    },
  });
  return { motion: anyMotion, AnimatePresence: (p: { children?: React.ReactNode }) => <>{p.children}</> };
});

import { FleetPanel } from '@/components/agents/FleetPanel';

afterEach(() => cleanup());

function renderPanel() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <FleetPanel />
    </QueryClientProvider>,
  );
}

describe('FIX-agents-004 agent name length limit', () => {
  it('caps the Create New Agent name field at 120 and shows the count', async () => {
    state.items = [];
    renderPanel();
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'Create your first agent' })); });
    const input = await screen.findByPlaceholderText('e.g., Research Sentinel') as HTMLInputElement;
    // The limit is enforced in the field (maxLength + a clamping
    // change handler), so an over-limit name can never sit in the
    // form the way the walk found it.
    expect(input.maxLength).toBe(120);
    // …and the limit is visible: the counter names it before any submit.
    expect(document.getElementById('agent-name-count')?.textContent).toBe('0/120');
    await act(async () => { fireEvent.change(input, { target: { value: 'Scout' } }); });
    expect(document.getElementById('agent-name-count')?.textContent).toBe('5/120');
    // A 600-char value can never sit in the field: the change handler
    // clamps to the cap (native maxLength alone is bypassed by
    // script-set values), so the field holds exactly 120.
    await act(async () => { fireEvent.change(input, { target: { value: 'a'.repeat(600) } }); });
    expect(input.value.length).toBe(120);
    expect(document.getElementById('agent-name-count')?.textContent).toBe('120/120');
  });

  it('caps the Configuration-tab name field at the same 120', async () => {
    state.items = [{
      id: 'agent_1', title: 'Scout',
      data: {
        name: 'Scout', type: 'general', description: 'Watches feeds', goals: [], tools: [],
        model: 'model-a', temperature: 0.3, maxTokens: 4096, enabled: false, status: 'dormant',
        tickCount: 2, successRate: 50, avgLatency: 1, createdAt: '2026-11-01T00:00:00.000Z', memory: [], logs: [],
      },
    }];
    renderPanel();
    const card = await screen.findByText('Scout');
    await act(async () => { fireEvent.click(card); });
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: /Configuration/ })); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Edit configuration' })); });
    const input = screen.getByLabelText('Agent name') as HTMLInputElement;
    expect(input.maxLength).toBe(120);
  });
});
