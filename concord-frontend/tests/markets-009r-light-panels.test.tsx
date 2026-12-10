// FIX-markets-009 re-walk pin — markets panels flip with
// the theme. The first cure flipped text tokens, but the
// panels stayed near-black (bg-[#111], bg-black/40), so
// light-theme dark text measured ~1:1 on them.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import React from 'react';

afterEach(() => cleanup());

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async () => ({ data: { ok: true, result: { markets: [], categories: [], facets: {}, positions: [], leaderboard: [] } } })),
  apiHelpers: { lens: { run: vi.fn(async () => ({ data: { ok: true, result: {} } })) } },
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }));
vi.mock('@/components/viz', () => ({ ChartKit: () => null }));
vi.mock('@/components/markets/DepthChart', () => ({ default: () => null }));

import PredictionMarkets from '@/components/markets/PredictionMarkets';

describe('FIX-markets-009 re-walk — panels flip with theme', () => {
  it('no non-flipping dark panel backgrounds remain', () => {
    const { container } = render(<PredictionMarkets />);
    const html = container.innerHTML;
    expect(html).not.toContain('bg-black/40');
    expect(html).not.toContain('bg-[#111]');
    expect(html).toContain('bg-lattice-void');
  });
});
