/**
 * /lenses/household — four-UX-state contract for the chore board.
 *
 * Home step 6 rewrote the board as a view of the household's Chore records (the same
 * records Chore Management shows), so these states now come from the lens data hook
 * instead of the old room/task macros. Loading, empty, error and populated each stay
 * distinct, and nothing is fabricated.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render } from '@testing-library/react';
import React from 'react';

let state: { items: unknown[]; isLoading: boolean; isError: boolean };
vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({ ...state, error: null, refetch: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn() }),
}));

import { ChoreBoard } from '@/components/household/ChoreBoard';

beforeEach(() => { state = { items: [], isLoading: false, isError: false }; });

describe('household chore board — four UX states', () => {
  it('LOADING: a spinner, not the empty message', () => {
    state = { items: [], isLoading: true, isError: false };
    const { container, queryByText } = render(<ChoreBoard />);
    expect(container.querySelector('.animate-spin')).toBeTruthy();
    expect(queryByText(/No chores yet/i)).toBeNull();
  });

  it('EMPTY: an honest next step and no invented rows', () => {
    const { getByText, queryByText } = render(<ChoreBoard />);
    expect(getByText(/No chores yet/i)).toBeTruthy();
    expect(queryByText(/Points so far/i)).toBeNull();
  });

  it('ERROR: an alert, distinct from empty', () => {
    state = { items: [], isLoading: false, isError: true };
    const { getByRole, queryByText } = render(<ChoreBoard />);
    expect(getByRole('alert').textContent).toMatch(/Could not load chores/i);
    expect(queryByText(/No chores yet/i)).toBeNull();
  });

  it('POPULATED: real chores in To do and Done, with points from done ones', () => {
    state = {
      items: [
        { id: 'a', title: 'Wash dishes', data: { room: 'Kitchen', assignee: 'Sam', points: 5 }, meta: { status: 'active' } },
        { id: 'b', title: 'Bins', data: { room: 'Yard', assignee: 'Sam', points: 20 }, meta: { status: 'completed' } },
      ],
      isLoading: false, isError: false,
    };
    const { getByText } = render(<ChoreBoard />);
    expect(getByText('Wash dishes')).toBeTruthy();
    expect(getByText('Bins')).toBeTruthy();
    expect(getByText(/20 pts · 1 done/)).toBeTruthy();
  });
});
