import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const get = vi.fn();
vi.mock('@/lib/api/client', () => ({ api: { get: (...a: unknown[]) => get(...a) } }));
vi.mock('@/lib/shell-poll', () => ({ shellPoll: () => false, shellRetry: false }));

import { SovereignHealthRibbon } from '@/components/shell/SovereignHealthRibbon';

function show(health: unknown) {
  get.mockResolvedValue({ data: { ok: true, health } });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SovereignHealthRibbon />
    </QueryClientProvider>,
  );
}
const five = { mode: 'five_brain', onlineCount: 5 };

describe('SovereignHealthRibbon', () => {
  beforeEach(() => get.mockReset());

  // The payload every non-operator gets: no uptime, heartbeat or substrate.
  it('a visitor sees the brains online, never Starting, when the models are up', async () => {
    show({ status: 'operational', brains: five });
    expect(await screen.findByText('5 brains online')).toBeInTheDocument();
    expect(screen.queryByText(/Starting/)).toBeNull();
    expect(screen.getByRole('status').title).toContain('Heartbeat is not reported to this account');
  });

  it('a visitor sees how many are online when only some are', async () => {
    show({ brains: { mode: 'partial', onlineCount: 2 } });
    expect(await screen.findByText('2 brains online')).toBeInTheDocument();
  });

  it('a visitor is told when none is online', async () => {
    show({ brains: { mode: 'fallback', onlineCount: 0 } });
    expect(await screen.findByText('Brains offline')).toBeInTheDocument();
  });

  it('claims nothing when the models are not reported', async () => {
    show({ status: 'operational' });
    await vi.waitFor(() => expect(get).toHaveBeenCalled());
    expect(await screen.findByText('Status unknown')).toBeInTheDocument();
  });

  it('an operator still sees Starting during a real warm-up, then the full verdict', async () => {
    show({ uptime: 20, brains: five, heartbeat: { alive: false }, substrate: { total: 1 } });
    expect(await screen.findByText('Starting · 5 brains online')).toBeInTheDocument();
  });

  it('an operator sees Degraded when the heartbeat stalls', async () => {
    show({ uptime: 5000, brains: five, heartbeat: { alive: false }, substrate: { total: 1 } });
    expect(await screen.findByText('Degraded · 5 brains online · stalled')).toBeInTheDocument();
  });
});
