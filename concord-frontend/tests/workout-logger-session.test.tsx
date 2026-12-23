/** Logging a workout: sets, the running total, the rest timer, saving and deleting. */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const h = vi.hoisted(() => ({ run: vi.fn(), logged: [] as unknown[], save: {} as unknown }));
vi.mock('@/lib/api/client', () => ({ lensRun: h.run }));
import { WorkoutLogger } from '@/components/fitness/WorkoutLogger';

const actionOf = (c: unknown[]) => (typeof c[0] === 'string' ? c[1] : (c[0] as { action: string }).action);
const calls = (a: string) => h.run.mock.calls.filter((c) => actionOf(c) === a);
const start = async (exercise = 'Squat') => {
  render(<WorkoutLogger />);
  fireEvent.click(await screen.findByText('Start workout'));
  fireEvent.change(screen.getByLabelText('Exercise name'), { target: { value: exercise } });
  fireEvent.keyDown(screen.getByLabelText('Exercise name'), { key: 'Enter' });
};
const row = (i: number) => within(screen.getAllByRole('row')[i + 1]);
const nums = (i: number) => row(i).getAllByRole('spinbutton') as HTMLInputElement[];

beforeEach(() => {
  h.logged = [];
  h.save = { data: { ok: true } };
  h.run.mockReset().mockImplementation(async (...c: unknown[]) => {
    const a = actionOf(c);
    if (a === 'workout-list') return { data: { ok: true, result: { workouts: h.logged } } };
    if (a === 'workout-save') return h.save;
    return { data: { ok: true } };
  });
  vi.stubGlobal('Audio', class { play() {} });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('WorkoutLogger', () => {
  it('counts only finished sets, and a new set copies the last one', async () => {
    await start();
    fireEvent.change(nums(0)[1], { target: { value: '100' } });
    fireEvent.click(screen.getByText('+ add set'));
    expect(nums(1).slice(0, 2).map((n) => n.value)).toEqual(['5', '100']);
    fireEvent.change(nums(1)[0], { target: { value: '3' } });
    fireEvent.change(nums(1)[2], { target: { value: '2' } });
    expect(screen.getByText('Vol: 0')).toBeTruthy();
    fireEvent.click(row(0).getByText('✓ Done'));
    fireEvent.click(row(1).getByText('✓ Done'));
    expect(screen.getByText('Vol: 800')).toBeTruthy();
    expect(screen.getByText('2/2 sets')).toBeTruthy();
    fireEvent.click(row(1).getByText('Undo'));
    expect(screen.getByText('Vol: 500')).toBeTruthy();
    fireEvent.click(row(1).getByTitle('Remove'));
    expect(screen.getByText('1/1 sets')).toBeTruthy();
  });

  it('times your rest, pauses, and starts over', async () => {
    await start();
    vi.useFakeTimers();
    const tick = (s: number) => act(() => { for (let i = 0; i < s; i++) vi.advanceTimersByTime(1000); });
    fireEvent.click(screen.getByText('✓ Done'));
    tick(31);
    expect(screen.getByText('0:59')).toBeTruthy();
    fireEvent.click(screen.getByTitle('Pause'));
    tick(5);
    expect(screen.getByText('0:59')).toBeTruthy();
    fireEvent.click(screen.getByTitle('Reset to 1:30'));
    expect(screen.getByText('1:30')).toBeTruthy();
    tick(90);
    expect(screen.queryByText('Rest')).toBeNull();
  });

  it('saves the session and goes back to the list', async () => {
    await start('Row');
    fireEvent.change(screen.getByDisplayValue('New workout'), { target: { value: 'Back day' } });
    h.logged = [{ id: 'w1', title: 'Back day', startedAt: '2026-12-01T10:00:00Z', exercises: [{ id: 'e', name: 'Row', sets: [{}, {}] }] }];
    fireEvent.click(screen.getByText('Finish'));
    expect(await screen.findByText(/1 exercise · 2 sets/)).toBeTruthy();
    const saved = (calls('workout-save')[0][0] as { input: { workout: { title: string; finishedAt: string; exercises: { name: string }[] } } }).input.workout;
    expect([saved.title, saved.exercises[0].name, !!saved.finishedAt]).toEqual(['Back day', 'Row', true]);
  });

  it('keeps the session open when saving is refused or fails', async () => {
    await start();
    h.save = { data: { ok: false, error: 'Too many workouts today' } };
    fireEvent.click(screen.getByText('Finish'));
    expect((await screen.findByRole('alert')).textContent).toBe('Too many workouts today');
    h.save = Promise.reject(new Error('offline'));
    fireEvent.click(screen.getByText('Finish'));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/still open/));
    expect(screen.getByText('Squat')).toBeTruthy();
  });

  it('deletes a logged workout only after you confirm', async () => {
    h.logged = [{ id: 'w1', title: 'Leg day', startedAt: '2026-12-01T10:00:00Z', exercises: [] }];
    render(<WorkoutLogger />);
    fireEvent.click(await screen.findByLabelText('Delete workout'));
    expect(calls('workout-delete')).toHaveLength(0);
    h.logged = [];
    fireEvent.click(screen.getByLabelText('Confirm delete'));
    expect(await screen.findByText(/No workouts yet/)).toBeTruthy();
    expect(calls('workout-delete')[0]).toEqual(['fitness', 'workout-delete', { id: 'w1' }]);
  });
});
