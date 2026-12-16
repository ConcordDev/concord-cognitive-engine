/**
 * Situation Room degraded-feed tier chip (FIX-news-001 — CB-1451).
 *
 * The shell header badges the News lens "Live" from its static
 * manifest tier even while the GDELT feed is unreachable and the desk
 * sits empty. The desk's own status line disclosed the degraded state
 * in small text, but nothing in badge form contradicted the header.
 * The room now renders a lens-local tier chip in its own header
 * whenever the feed is not fresh — "Data degraded · showing the
 * library" when unreachable, "Data delayed · last pull … ago" when
 * stale — superseding the badge visually; a fresh feed renders no
 * chip (the Live claim is then true).
 *
 * Pristine control: on the pre-fix room the degraded legs fail — no
 * sr-tier-chip exists at any feed status.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

const fetchSituation = vi.fn();
vi.mock('@/components/news/room/roomApi', async (importActual) => {
  const actual = await importActual<typeof import('@/components/news/room/roomApi')>();
  return { ...actual, fetchSituation: (...a: unknown[]) => fetchSituation(...a) };
});

import { SituationRoom } from '@/components/news/room/SituationRoom';

function situation(status: 'fresh' | 'stale' | 'unavailable') {
  return {
    ok: true,
    result: {
      window: { hours: 24, from: '', to: '' },
      feed: {
        status,
        reasons: status === 'unavailable' ? ['rate_limited'] : [],
        fetchedAt: status === 'fresh' ? new Date().toISOString() : new Date(Date.now() - 2 * 3600_000).toISOString(),
        categories: {},
        sources: [],
      },
      stories: [],
      regions: [],
      arcs: [],
      timeline: [],
      counts: { stories: 0, placed: 0, mentioned: 0, outlet: 0, unplaced: 0, undated: 0, live: 0, library: 0 },
    },
  };
}

describe('FIX-news-001 — the room states its real tier in badge form while degraded', () => {
  beforeEach(() => { fetchSituation.mockReset(); });

  it('unreachable feed: the Degraded chip renders', async () => {
    fetchSituation.mockResolvedValue(situation('unavailable'));
    render(<SituationRoom />);
    const chip = await screen.findByTestId('sr-tier-chip');
    expect(chip.textContent).toContain('Data degraded');
    expect(chip.textContent).toContain('showing the library');
    expect(chip.getAttribute('data-s')).toBe('unavailable');
  });

  it('stale feed: the Delayed chip renders with the pull age', async () => {
    fetchSituation.mockResolvedValue(situation('stale'));
    render(<SituationRoom />);
    const chip = await screen.findByTestId('sr-tier-chip');
    expect(chip.textContent).toContain('Data delayed');
    expect(chip.textContent).toContain('last pull 2h ago');
    expect(chip.getAttribute('data-s')).toBe('stale');
  });

  it('fresh feed: no chip — the Live claim stands true', async () => {
    fetchSituation.mockResolvedValue(situation('fresh'));
    render(<SituationRoom />);
    await screen.findByTestId('sr-feed');
    expect(screen.queryByTestId('sr-tier-chip')).toBeNull();
  });
});
