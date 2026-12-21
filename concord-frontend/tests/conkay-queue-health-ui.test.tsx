// UI pins for the queue banner/cancel and the health ribbon label.
// Logic pins live in conkay-queue-health-viewport.test.ts.
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiGet = vi.fn();
vi.mock('@/lib/api/client', () => ({ api: { get: (...a: unknown[]) => apiGet(...a) } }));
vi.mock('@/lib/shell-poll', () => ({ shellPoll: () => false, shellRetry: false }));

import { KayLog } from '@/components/conkay/workshop/KayLog';
import { SovereignHealthRibbon } from '@/components/shell/SovereignHealthRibbon';
import type { WorkshopController } from '@/components/conkay/workshop/useWorkshopController';

describe('KayLog queue visibility', () => {
  it('shows count, order and a cancel per queued ask', () => {
    const cancelQueued = vi.fn();
    const c = {
      messages: [
        { id: 'm1', role: 'user', text: 't_w = 8 mm and re-run', at: new Date().toISOString(), queued: true },
        { id: 'm2', role: 'user', text: 'make it lighter', at: new Date().toISOString(), queued: true },
      ],
      busy: true, clearArmed: false, setClearArmed: vi.fn(), clearConversation: vi.fn(),
      listRef: { current: null }, onChip: vi.fn(), guest: false, build: null,
      queue: [
        { id: 'q1', label: 't_w = 8 mm and re-run', kind: 'send', text: 't_w = 8 mm and re-run', msgId: 'm1' },
        { id: 'q2', label: 'make it lighter', kind: 'send', text: 'make it lighter', msgId: 'm2' },
      ],
      cancelQueued,
    } as unknown as WorkshopController;
    render(<KayLog c={c} />);
    const banner = screen.getByTestId('kay-queue');
    expect(banner.textContent).toContain('Queued (2)');
    expect(banner.textContent).toContain('1. t_w = 8 mm and re-run');
    expect(screen.getAllByTestId('kay-queued-badge')).toHaveLength(2);
    fireEvent.click(screen.getAllByTestId('kay-queue-cancel')[1]);
    expect(cancelQueued).toHaveBeenCalledWith('q2');
  });
});

describe('SovereignHealthRibbon', () => {
  it('member payload (brains only) reads brains online, not Starting', async () => {
    apiGet.mockResolvedValue({ data: { ok: true, health: { status: 'operational', brains: { mode: 'five_brain', onlineCount: 5 } } } });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={qc}><SovereignHealthRibbon /></QueryClientProvider>);
    expect(await screen.findByText('5 brains online')).toBeTruthy();
    expect(screen.queryByText('Starting')).toBeNull();
  });

  it('operator payload shows heartbeat age', async () => {
    apiGet.mockResolvedValue({
      data: {
        ok: true,
        health: {
          uptime: 7200,
          brains: { mode: 'five_brain', onlineCount: 5 },
          heartbeat: { tick: 480, lastTickAgoMs: 9000, alive: true },
          substrate: { total: 1200, compacted: 30 },
        },
      },
    });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={qc}><SovereignHealthRibbon /></QueryClientProvider>);
    expect(await screen.findByText('5 brains online · tick 9s ago')).toBeTruthy();
  });
});
