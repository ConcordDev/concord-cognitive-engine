// FIX-markets-009 pin — markets surfaces use theme-flipping
// lattice text tokens (and light-theme AA accent shades)
// instead of dark-only hard-coded greys that measured
// ~1.72:1–2.48:1 in light theme.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import React from 'react';

afterEach(() => cleanup());

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async () => ({ data: { ok: true, result: { markets: [], categories: [], facets: {}, positions: [], leaderboard: [] } } })),
  apiHelpers: { lens: { run: vi.fn(async () => ({ data: { ok: true, result: {} } })) } },
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }));
vi.mock('@/components/viz', () => ({ ChartKit: () => null }));
vi.mock('@/components/markets/DepthChart', () => ({ default: () => null }));
vi.mock('@/components/dtu/SaveAsDtuButton', () => ({ SaveAsDtuButton: () => null }));
vi.mock('framer-motion', () => ({ motion: new Proxy({}, { get: () => 'div' }) }));
vi.mock('@tanstack/react-query', () => ({ useMutation: () => ({ mutate: () => {}, isPending: false }) }));

import { MarketsQuoteDetail } from '@/components/markets/MarketsQuoteDetail';
import PredictionMarkets from '@/components/markets/PredictionMarkets';

describe('FIX-markets-009 — light-theme AA tokens', () => {
  it('Quote Research heading uses the flipping lattice text token', () => {
    render(<MarketsQuoteDetail />);
    const heading = screen.getByText('Quote Research');
    expect(heading.className).toContain('text-lattice-text');
    expect(heading.className).not.toContain('text-white');
  });

  it('Prediction Markets heading carries a light-theme AA shade', () => {
    render(<PredictionMarkets />);
    const heading = screen.getByText('Prediction Markets');
    expect(heading.className).toContain('[.light_&]:text-indigo-700');
  });
});
