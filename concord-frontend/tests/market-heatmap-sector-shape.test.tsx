/**
 * MarketHeatmap sector payload shape (FIX-marketing-008 completion).
 *
 * The market sector-performance macro returns sectors in the server's own
 * shape — { sector, etf, pct, price, marketCap, topSymbols } — with pct
 * null for windows the quote endpoint cannot serve and NO `topMovers`
 * field. The tile used to read `s.topMovers.length` unguarded, so the
 * Marketing lens's Sectors tab crashed into its error boundary whenever
 * quotes were reachable (walked live 2026-12-01, reproduced twice).
 * These legs render the component against the server's real payload.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

const apiPostMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  api: { post: (...args: unknown[]) => apiPostMock(...args) },
}));

import { MarketHeatmap } from '@/components/market/MarketHeatmap';

const SERVER_PAYLOAD = {
  data: {
    ok: true,
    result: {
      sectors: [
        { sector: 'Technology', etf: 'XLK', pct: 1.23, price: 210.5, marketCap: 3.2e12, topSymbols: ['AAPL', 'MSFT', 'NVDA'] },
        { sector: 'Energy', etf: 'XLE', pct: null, price: null, marketCap: null },
      ],
      range: '1D',
      source: 'yahoo-finance',
      notes: null,
    },
  },
};

beforeEach(() => {
  apiPostMock.mockReset();
});

describe('MarketHeatmap renders the sector-performance payload shape', () => {
  it('renders tiles from the server shape (topSymbols, null pct, null marketCap) without throwing', async () => {
    apiPostMock.mockResolvedValue(SERVER_PAYLOAD);
    render(<MarketHeatmap />);
    expect(await screen.findByText('Technology')).toBeTruthy();
    expect(await screen.findByText('Energy')).toBeTruthy();
    expect(screen.getByText('+1.23%')).toBeTruthy();
    expect(screen.getByText('—')).toBeTruthy();
    expect(screen.getByText(/AAPL · MSFT · NVDA/)).toBeTruthy();
    expect(screen.getByText(/\$3200B mkt cap/)).toBeTruthy();
  });

  it('renders the header and an empty grid when no sectors come back (quotes unavailable)', async () => {
    apiPostMock.mockResolvedValue({ data: { ok: false, error: 'quotes unavailable' } });
    render(<MarketHeatmap />);
    expect(await screen.findByText(/Market heatmap/i)).toBeTruthy();
    expect(screen.queryByText('Technology')).toBeNull();
  });
});
