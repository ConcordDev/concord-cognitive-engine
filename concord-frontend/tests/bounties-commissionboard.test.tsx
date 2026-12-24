import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import React from 'react';
const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'poster_1' } }) }));
import CommissionBoard from '@/components/bounties/CommissionBoard';
const commission = {
  id: 'com_1', title: 'Fix the login race', description: 'A real race needs a fix.',
  posterId: 'poster_1', posterName: 'Poster', claimantId: null, claimantName: null,
  category: 'bug', difficulty: 'advanced', tags: ['auth'], visibility: 'public',
  status: 'open', displayStatus: 'open', deadline: null, timezone: 'UTC',
  milestones: [{ id: 'ms1', title: 'Reproduce', status: 'open' }], submissions: [], disputes: [],
  advisory: null, projectLink: null, createdAt: '2026-12-23T00:00:00Z', rewardsOpen: false,
  counts: { submissions: 0, waiting: 0, changesRequested: 0, accepted: 0, milestonesConfirmed: 0, milestonesTotal: 1, openDisputes: 0 },
};
beforeEach(() => {
  lensRun.mockReset();
  lensRun.mockImplementation(async (_d: string, action: string) => {
    if (action === 'board-list') return { data: { ok: true, result: {
      commissions: [commission], total: 1, showing: 1, boardTotal: 1, rewardsOpen: false,
      aggregates: { byCategory: { bug: 1 }, byDifficulty: { advanced: 1 }, byStatus: { open: 1 } },
    } } };
    if (action === 'board-my') return { data: { ok: true, result: { posted: [commission], claimed: [], rewardsOpen: false } } };
    return { data: { ok: true, result: {} } };
  });
});
describe('Commission Board', () => {
  it('states rewards are not open and shows no amount/payout controls', async () => {
    render(<CommissionBoard />);
    await waitFor(() => expect(screen.getByText(/Rewards are not open yet/)).toBeTruthy());
    expect(screen.queryByRole('button', { name: /pay|stake|escrow|claim reward/i })).toBeNull();
    expect(screen.queryByLabelText(/reward|amount|payout/i)).toBeNull();
  });
  it('rooms once and counts reconcile in words', async () => {
    render(<CommissionBoard />);
    await waitFor(() => expect(screen.getByText(/Showing 1 of 1 in this room \(1 on the whole board\)/)).toBeTruthy());
    for (const label of ['Open', 'Claimed', 'In review', 'Milestones', 'Disputes', 'My commissions'])
      expect(screen.getAllByRole('button', { name: new RegExp(label) }).length).toBeGreaterThan(0);
    expect(screen.getByText(/No leaderboard, no face wall/)).toBeTruthy();
  });
  it('selected commission state, milestones and queue counts agree', async () => {
    render(<CommissionBoard />);
    await waitFor(() => expect(screen.getByText(/0 submissions \(0 waiting, 0 changes requested, 0 accepted\)/)).toBeTruthy());
    expect(screen.getByText(/0 of 1 confirmed by the poster/)).toBeTruthy();
    expect(screen.getByText(/Not surfaced while rewards are off/)).toBeTruthy();
  });
});
