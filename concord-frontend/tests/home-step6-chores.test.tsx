/** Home step 6 (dossier 2): one chore system. Board, rotation, templates and allowance are views of the Chore records. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import { rotate, tickPatch, totals, choreFromTemplate, isDone, type ChoreRecord } from '@/components/household/chore-model';

const store: Record<string, Array<Record<string, unknown>>> = {};
const updateSpy = vi.fn(async () => ({}));
const createSpy = vi.fn(async () => ({}));
vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: (_d: string, type: string) => ({
    items: store[type] || [], isLoading: false, isError: false, error: null,
    refetch: vi.fn(), create: createSpy, update: updateSpy, remove: vi.fn(),
  }),
}));
vi.mock('@/lib/api/client', () => ({ lensRun: vi.fn(async () => ({ data: { ok: true, result: { templates: [] } } })) }));

import { ChoreBoard } from '@/components/household/ChoreBoard';
import { ChoreRotation } from '@/components/household/ChoreRotation';
import { AllowanceTracker } from '@/components/household/AllowanceTracker';

const chore = (id: string, title: string, data: Record<string, unknown> = {}, status = 'active') => ({ id, title, data: { name: title, ...data }, meta: { status } });

describe('chore model', () => {
  const c = (id: string, assignee = '', status = 'active', points = 10): ChoreRecord => ({ id, title: id, data: { assignee, points }, meta: { status } });
  it('rotation hands chores round the real people, both get work', () => {
    const plan = rotate([c('a'), c('b'), c('c')], ['TEST Parent', 'Kid']);
    expect(plan.map((p) => p.to)).toEqual(['TEST Parent', 'Kid', 'TEST Parent']);
    expect(rotate([c('a')], [])).toEqual([]);
    expect(rotate([c('a'), c('b')], ['X', 'Y'], 1).map((p) => p.to)).toEqual(['Y', 'X']);
  });
  it('tick toggles done and back', () => {
    const open = c('a');
    const p = tickPatch(open, '2026-12-17');
    expect(p.meta.status).toBe('completed');
    expect(p.data.lastCompleted).toBe('2026-12-17');
    expect(tickPatch({ ...open, ...p } as ChoreRecord).meta.status).toBe('active');
    expect(isDone({ ...open, meta: p.meta })).toBe(true);
  });
  it('points and allowance come from chores marked done', () => {
    const t = totals([c('a', 'Kid', 'completed', 10), c('b', 'Kid', 'completed', 20), c('c', 'Kid', 'active', 99), c('d', 'Mum', 'completed', 5)], 0.1);
    expect(t[0]).toEqual({ person: 'Kid', points: 30, choresDone: 2, allowance: 3 });
    expect(t[1].allowance).toBe(0.5);
  });
  it('a template becomes an ordinary chore', () => {
    const t = choreFromTemplate({ name: 'Bins', frequency: 'weekly', room: 'Yard', assignee: null, effort: 'heavy' });
    expect(t.title).toBe('Bins');
    expect(t.data).toMatchObject({ room: 'Yard', points: 20, isRecurring: true });
  });
});

describe('chore views share one store', () => {
  beforeEach(() => { vi.clearAllMocks(); for (const k of Object.keys(store)) delete store[k]; });

  it('rotation over the family saves the assignee on each chore', async () => {
    store.Chore = [chore('c1', 'Dishes'), chore('c2', 'Trash')];
    store.FamilyMember = [chore('f1', 'TEST Parent'), chore('f2', 'Kid')];
    render(<ChoreRotation />);
    expect(screen.queryByText(/Alex|Sam|Jordan/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Apply/ }));
    await waitFor(() => expect(updateSpy).toHaveBeenCalledTimes(2));
    const calls = updateSpy.mock.calls as unknown as Array<[string, { data: { assignee: string } }]>;
    expect(calls.map((x) => [x[0], x[1].data.assignee])).toEqual([['c1', 'TEST Parent'], ['c2', 'Kid']]);
  });

  it('rotation asks for people first when nobody lives here yet', () => {
    store.Chore = [chore('c1', 'Dishes')];
    render(<ChoreRotation />);
    expect(screen.getByText(/Add the people who live here first/)).toBeInTheDocument();
  });

  it('ticking a chore on the board marks it done in the one store', async () => {
    store.Chore = [chore('c1', 'Dishes', { room: 'Kitchen', assignee: 'Kid', points: 10 })];
    render(<ChoreBoard />);
    fireEvent.click(screen.getByRole('button', { name: 'Mark Dishes done' }));
    await waitFor(() => expect(updateSpy).toHaveBeenCalledTimes(1));
    const [id, patch] = (updateSpy.mock.calls as unknown as Array<[string, { meta: { status: string } }]>)[0];
    expect(id).toBe('c1');
    expect(patch.meta.status).toBe('completed');
  });

  it('allowance reads the same chores', () => {
    store.Chore = [chore('c1', 'Dishes', { assignee: 'Kid', points: 20 }, 'completed')];
    render(<AllowanceTracker />);
    expect(screen.getAllByText('$1.00').length).toBeGreaterThan(0);
  });
});
