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
  it('a visitor sees Online, never Starting, when the models are up', async () => {
    show({ status: 'operational', brains: five });
    expect(await screen.findByText('Online')).toBeInTheDocument();
    expect(screen.queryByText('Starting')).toBeNull();
    expect(screen.getByRole('status').title).toBe('5 of 5 AI models online');
  });

  it('a visitor sees Partly online and AI offline when that is what is reported', async () => {
    show({ brains: { mode: 'partial', onlineCount: 2 } });
    expect(await screen.findByText('Partly online')).toBeInTheDocument();
  });

  it('a visitor sees AI offline when no model is up', async () => {
    show({ brains: { mode: 'fallback', onlineCount: 0 } });
    expect(await screen.findByText('AI offline')).toBeInTheDocument();
  });

  it('claims nothing when the models are not reported', async () => {
    show({ status: 'operational' });
    await vi.waitFor(() => expect(get).toHaveBeenCalled());
    expect(await screen.findByText('Status unknown')).toBeInTheDocument();
  });

  it('an operator still sees Starting during a real warm-up, then the full verdict', async () => {
    show({ uptime: 20, brains: five, heartbeat: { alive: false }, substrate: { total: 1 } });
    expect(await screen.findByText('Starting')).toBeInTheDocument();
  });

  it('an operator sees Degraded when the heartbeat stalls', async () => {
    show({ uptime: 5000, brains: five, heartbeat: { alive: false }, substrate: { total: 1 } });
    expect(await screen.findByText('Degraded')).toBeInTheDocument();
  });
});
