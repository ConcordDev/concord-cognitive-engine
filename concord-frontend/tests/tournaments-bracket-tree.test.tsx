/**
 * Tournaments: an elimination bracket is drawn as a tree. Rounds are named back from the
 * final, and bouts the server hasn't created yet show who feeds them.
 */
import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import React from 'react';
import { BracketView, roundName } from '@/components/tournaments/BracketView';
import type { Tournament, TMatch } from '@/components/tournaments/types';

const e = (id: string, seed: number) => ({ id, name: id.toUpperCase(), seed, rating: 0, checkedIn: true, eliminated: false, roster: [] });
const m = (over: Partial<TMatch>): TMatch => ({ id: `m${over.round}${over.slotIndex}`, bracket: 'winners', round: 1, slotIndex: 0, aId: null, bId: null, scoreA: 0, scoreB: 0, winnerId: null, status: 'pending', ...over });
// Five entrants: four first-round bouts, three of them byes to the top seeds.
const five = { entrants: ['p1', 'p2', 'p3', 'p4', 'p5'].map((id, i) => e(id, i + 1)), matches: [
  m({ round: 1, slotIndex: 0, aId: 'p1', status: 'bye', winnerId: 'p1' }),
  m({ round: 1, slotIndex: 1, aId: 'p4', bId: 'p5' }),
  m({ round: 1, slotIndex: 2, aId: 'p2', status: 'bye', winnerId: 'p2' }),
  m({ round: 1, slotIndex: 3, aId: 'p3', status: 'bye', winnerId: 'p3' }),
] } as unknown as Tournament;

describe('elimination bracket tree', () => {
  it('names rounds back from the final', () => {
    expect([1, 2, 3].map((r) => roundName(r, 3, false))).toEqual(['Quarterfinals', 'Semifinals', 'Final']);
    expect(roundName(4, 4, true)).toBe('Winners final');
    expect(roundName(1, 5, false)).toBe('Round 1');
  });

  it('draws every round up to the final, with bouts still to come', () => {
    render(<BracketView t={five} canReport={false} onReport={() => {}} busy={false} />);
    const r2 = screen.getByTestId('bracket-round-2'), r3 = screen.getByTestId('bracket-round-3');
    expect(within(screen.getByTestId('bracket-round-1')).getByText('Quarterfinals')).toBeInTheDocument();
    expect(within(r2).getByText('Winners of Quarterfinals bouts 1 and 2')).toBeInTheDocument();
    expect(within(r2).getByText('Winners of Quarterfinals bouts 3 and 4')).toBeInTheDocument();
    expect(within(r3).getByText('Final')).toBeInTheDocument();
    expect(within(r3).getByText('Winners of Semifinals bouts 1 and 2')).toBeInTheDocument();
  });

  it('keeps round robin as a plain list of rounds', () => {
    const rr = { entrants: [e('a', 1), e('b', 2)], matches: [m({ bracket: 'round_robin', aId: 'a', bId: 'b' })] } as unknown as Tournament;
    render(<BracketView t={rr} canReport={false} onReport={() => {}} busy={false} />);
    expect(screen.getByText('Round 1')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Bracket' })).toBeNull();
  });
});
