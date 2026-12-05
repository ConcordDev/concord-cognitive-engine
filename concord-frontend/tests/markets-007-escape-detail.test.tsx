// FIX-markets-007 pin — Escape closes the market detail
// (it previously closed only via its Close button, while
// the Share dialog already honoured Escape).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, fireEvent, screen, waitFor, cleanup } from '@testing-library/react';
import React from 'react';

afterEach(() => cleanup());

const market = {
  id: 'mkt1',
  question: 'Will it rain tomorrow?',
  description: '',
  category: 'weather',
  resolutionCriteria: '',
  creatorId: 'u1',
  poolYes: 10,
  poolNo: 10,
  totalPool: 20,
  yesProbability: 0.5,
  noProbability: 0.5,
  yesPercent: 50,
  noPercent: 50,
  status: 'open',
  outcome: null,
  openedAt: 0,
  closesAt: null,
  resolvedAt: null,
  tradeCount: 0,
  resolution: null,
};

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (_domain: string, action: string) => {
    if (action === 'market-list')
      return { data: { ok: true, result: { markets: [market], categories: [], facets: {} } } };
    if (action === 'market-get') return { data: { ok: true, result: { market } } };
    if (action === 'market-history') return { data: { ok: true, result: { points: [] } } };
    if (action === 'order-book')
      return {
        data: {
          ok: true,
          result: { marketId: 'mkt1', currentYesProbability: 0.5, yesBids: [], noBids: [], restingCount: 0, myOrders: [] },
        },
      };
    if (action === 'my-positions') return { data: { ok: true, result: { positions: [] } } };
    if (action === 'leaderboard') return { data: { ok: true, result: { leaderboard: [] } } };
    return { data: { ok: true, result: {} } };
  }),
}));

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }));
vi.mock('@/components/viz', () => ({ ChartKit: () => null }));
vi.mock('@/components/markets/DepthChart', () => ({ default: () => null }));

import PredictionMarkets from '@/components/markets/PredictionMarkets';

describe('FIX-markets-007 — Escape closes market detail', () => {
  it('opens the detail, then Escape closes it', async () => {
    const { container } = render(<PredictionMarkets />);
    const opener = await screen.findByText('Will it rain tomorrow?');
    fireEvent.click(opener);
    await waitFor(() => expect(container.querySelector('#market-detail')).toBeTruthy());
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(container.querySelector('#market-detail')).toBeNull());
  });
});
