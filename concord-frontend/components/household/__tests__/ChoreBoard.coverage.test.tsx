// Behaviour coverage for the chore board: to-do / done columns, tick to
// complete, points from completed chores, empty state, and load error.

import React from 'react';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const updateSpy = vi.fn(async () => ({}));
let items: Array<Record<string, unknown>> = [];
let isLoading = false;
let isError = false;

vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({
    items, isLoading, isError, error: isError ? new Error('offline') : null,
    refetch: vi.fn(), create: vi.fn(), update: updateSpy, remove: vi.fn(),
  }),
}));

import { ChoreBoard } from '../ChoreBoard';

const chore = (id: string, title: string, data: Record<string, unknown> = {}, status = 'active') => ({
  id, title, data: { name: title, ...data }, meta: { status },
});

afterEach(() => cleanup());
beforeEach(() => {
  updateSpy.mockClear();
  isLoading = false;
  isError = false;
  items = [];
});

describe('ChoreBoard', () => {
  it('renders to-do and done chores, points, and ticks a chore complete', async () => {
    items = [
      chore('t1', 'Mop floor', { room: 'Kitchen', assignee: 'Sam', points: 20 }),
      chore('t2', 'Wipe counters', { room: 'Kitchen', assignee: 'Ana', points: 10 }, 'completed'),
    ];
    render(<ChoreBoard />);
    expect(screen.getByText('Mop floor')).toBeInTheDocument();
    expect(screen.getByText('Wipe counters')).toBeInTheDocument();
    expect(screen.getAllByText('Kitchen').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Ana').length).toBeGreaterThan(0);
    expect(screen.getByText(/10 pts/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Mark Mop floor done' }));
    await waitFor(() => expect(updateSpy).toHaveBeenCalledTimes(1));
    const [id, patch] = updateSpy.mock.calls[0] as unknown as [string, { meta: { status: string } }];
    expect(id).toBe('t1');
    expect(patch.meta.status).toBe('completed');
  });

  it('puts a completed chore back on the to-do list', async () => {
    items = [chore('t2', 'Wipe counters', { room: 'Kitchen', assignee: 'Ana', points: 10 }, 'completed')];
    render(<ChoreBoard />);
    fireEvent.click(screen.getByRole('button', { name: 'Put Wipe counters back on the to-do list' }));
    await waitFor(() => expect(updateSpy).toHaveBeenCalledTimes(1));
    const [, patch] = updateSpy.mock.calls[0] as unknown as [string, { meta: { status: string } }];
    expect(patch.meta.status).toBe('active');
  });

  it('shows empty states, and an error when the chore list cannot load', () => {
    const empty = render(<ChoreBoard />);
    expect(empty.container.textContent).toMatch(/No chores yet/);
    expect(empty.container.textContent).toMatch(/Nothing ticked off yet/);
    cleanup();

    isError = true;
    render(<ChoreBoard />);
    expect(screen.getByRole('alert').textContent).toMatch(/Could not load chores/);
  });
});
