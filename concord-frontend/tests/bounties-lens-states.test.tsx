/**
 * /lenses/bounties — Commission Board UX states (Tier 2 redesign, money off).
 * Loading role=status, error role=alert with working Retry, honest empty,
 * populated rows with reconciling counts, room buttons real. Driven by a
 * mocked lensRun in the exact board-list/board-my shapes the server returns.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'poster_1' } }) }));
vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => React.createElement('div', null, children),
}));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
import BountiesPage from '@/app/lenses/bounties/page';
const commission = {
  id: 'com_1', title: 'Fix the login race', description: 'A real race needs a fix.',
  posterId: 'poster_1', claimantId: null, category: 'bug', difficulty: 'advanced', tags: [],
  visibility: 'public', status: 'open', displayStatus: 'open', deadline: null, timezone: 'UTC',
  milestones: [], submissions: [], disputes: [], advisory: null, projectLink: null,
  createdAt: '2026-12-23T00:00:00Z', rewardsOpen: false,
  counts: { submissions: 0, waiting: 0, changesRequested: 0, accepted: 0, milestonesConfirmed: 0, milestonesTotal: 0, openDisputes: 0 },
};
function mockBoard(rows: unknown[]) {
  lensRun.mockImplementation(async (_d: string, action: string) => {
    if (action === 'board-list') return { data: { ok: true, result: {
      commissions: rows, total: rows.length, showing: rows.length, boardTotal: rows.length, rewardsOpen: false,
      aggregates: { byCategory: rows.length ? { bug: 1 } : {}, byDifficulty: rows.length ? { advanced: 1 } : {}, byStatus: rows.length ? { open: 1 } : {} },
    } } };
    if (action === 'board-my') return { data: { ok: true, result: { posted: rows, claimed: [], rewardsOpen: false } } };
    return { data: { ok: true, result: {} } };
  });
}
beforeEach(() => lensRun.mockReset());
describe('bounties Commission Board states', () => {
  it('LOADING: role=status while the board is in flight', async () => {
    lensRun.mockImplementation(async (_d: string, action: string) => {
      await new Promise(r => setTimeout(r, 300));
      if (action === 'board-list') return { data: { ok: true, result: { commissions: [], total: 0, showing: 0, boardTotal: 0,
        aggregates: { byCategory: {}, byDifficulty: {}, byStatus: {} } } } };
      return { data: { ok: true, result: { posted: [], claimed: [] } } };
    });
    render(<BountiesPage />);
    expect(screen.getByRole('status')).toBeTruthy();
    expect(screen.getByText(/Rewards are not open yet/)).toBeTruthy();
    await waitFor(() => expect(screen.getByText(/No open commissions match/)).toBeTruthy());
  });
  it('EMPTY: honest empty state, no invented commissions', async () => {
    mockBoard([]);
    render(<BountiesPage />);
    await waitFor(() => expect(screen.getByText(/No open commissions match/)).toBeTruthy());
  });
  it('ERROR: role=alert with a working Retry that re-fetches', async () => {
    let calls = 0;
    lensRun.mockImplementation(async (_d: string, action: string) => {
      if (action === 'board-list') { calls += 1;
        if (calls === 1) return { data: { ok: false, error: 'board unavailable' } };
        return { data: { ok: true, result: { commissions: [], total: 0, showing: 0, boardTotal: 0,
          aggregates: { byCategory: {}, byDifficulty: {}, byStatus: {} } } } };
      }
      return { data: { ok: true, result: { posted: [], claimed: [] } } };
    });
    render(<BountiesPage />);
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.getByText(/No open commissions match/)).toBeTruthy());
    expect(calls).toBeGreaterThan(1);
  });
  it('POPULATED: real commission rows, reconciling counts, no payout language', async () => {
    mockBoard([commission]);
    render(<BountiesPage />);
    await waitFor(() => expect(screen.getAllByText('Fix the login race').length).toBeGreaterThan(0));
    expect(screen.getByText(/Showing 1 of 1 in this room \(1 on the whole board\)/)).toBeTruthy();
    expect(screen.queryByText(/paid out|open pool|CC earned/i)).toBeNull();
  });
  it('a11y: room controls are real buttons with accessible text', async () => {
    mockBoard([]);
    render(<BountiesPage />);
    await waitFor(() => expect(screen.getByText(/No open commissions match/)).toBeTruthy());
    for (const label of ['Open', 'Claimed', 'In review', 'Milestones', 'Disputes', 'My commissions'])
      expect(screen.getByRole('button', { name: new RegExp(label) })).toBeTruthy();
  });
});
