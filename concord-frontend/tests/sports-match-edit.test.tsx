/** CB-1451 FIX-sports-002 — Matches panel cards gain an Edit affordance
 * (the sweep fix's Edit lives on a different panel/store). Scores and a
 * recorded result are never in the edit payload. */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

const { update } = vi.hoisted(() => ({ update: vi.fn() }));
vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({
    items: [{
      id: 'g1',
      title: 'TestHome vs TestAway',
      data: {
        title: 'TestHome vs TestAway', sport: 'Soccer', team: 'TestHome', opponent: 'TestAway',
        date: '2026-11-29', time: '', location: '', result: 'win', scoreHome: 2, scoreAway: 1, notes: '',
      },
    }],
    isLoading: false, isError: false, error: null, refetch: vi.fn(),
    create: vi.fn(), createMut: { isPending: false },
    update, updateMut: { isPending: false },
    remove: vi.fn(), deleteMut: { isPending: false },
  }),
}));

import { SportsMatchesPanel } from '@/components/sports/SportsMatchesPanel';

beforeEach(() => { update.mockReset(); update.mockResolvedValue({ ok: true }); });

describe('sports-002 — match details edit', () => {
  it('Edit opens a prefilled form with no score fields; saving renames the opponent and never sends scores', async () => {
    const view = render(<SportsMatchesPanel />);
    await view.findByText('TestHome vs TestAway');
    fireEvent.click(view.getByLabelText('Edit match TestHome vs TestAway'));
    const opponent = await view.findByLabelText('Opponent');
    expect(opponent).toHaveValue('TestAway');
    expect(view.getByLabelText('Your team')).toHaveValue('TestHome');
    expect(view.queryByLabelText(/Your score/)).toBeNull();
    fireEvent.change(opponent, { target: { value: 'TestAway Renamed' } });
    fireEvent.click(view.getByRole('button', { name: 'Save match' }));
    await waitFor(() => expect(update).toHaveBeenCalled());
    const [id, payload] = update.mock.calls[0] as [string, { title: string; data: Record<string, unknown> }];
    expect(id).toBe('g1');
    expect(payload.data.opponent).toBe('TestAway Renamed');
    expect(payload.data).not.toHaveProperty('scoreHome');
    expect(payload.data).not.toHaveProperty('scoreAway');
    expect(payload.data).not.toHaveProperty('result');
  });
});
