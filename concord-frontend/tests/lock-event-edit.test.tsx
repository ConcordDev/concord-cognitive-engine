/** CB-1451 FIX-lock-004 (edit leg) — a recorded lock event can be
 * edited in place: the chip gains an Edit control, the inline form is
 * prefilled, and Save sends updateLockEvent and updates the chip. */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));
vi.mock('@/components/viz', () => ({
  ChartKit: () => null,
  TimelineView: () => null,
  TreeView: () => null,
  SwimlaneView: () => null,
  HeatmapView: () => null,
  GraphView: () => null,
}));

import { LockProfiler } from '@/components/lock/LockProfiler';

const ok = (result: unknown) => Promise.resolve({ data: { ok: true, result, error: null } });

beforeEach(() => {
  lensRunMock.mockReset();
  lensRunMock.mockImplementation((_d: string, action: string, input: Record<string, unknown>) => {
    if (action === 'recordLockEvent') {
      return ok({ recorded: { id: 'lt_test1', ...input }, totalEvents: 1 });
    }
    if (action === 'updateLockEvent') {
      return ok({ updated: { id: input.id, thread: input.thread, lock: input.lock, action: input.action, waitMs: input.waitMs, holdMs: input.holdMs, stack: input.stack, ts: 4242 }, totalEvents: 1 });
    }
    return ok({});
  });
});

describe('lock-004 — edit a recorded event', () => {
  it('chip Edit opens a prefilled form; Save sends updateLockEvent and renames the chip', async () => {
    render(<LockProfiler />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Record' })).not.toBeDisabled());
    fireEvent.change(screen.getByLabelText('thread name'), { target: { value: 'worker-test' } });
    fireEvent.change(screen.getByLabelText('lock name'), { target: { value: 'accounts' } });
    fireEvent.change(screen.getByLabelText('hold milliseconds'), { target: { value: '99' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record' }));
    const editBtn = await screen.findByLabelText('Edit event worker-test accounts acquire');
    fireEvent.click(editBtn);
    const hold = await screen.findByLabelText('edit hold milliseconds');
    expect(hold).toHaveValue(99);
    fireEvent.change(hold, { target: { value: '150' } });
    fireEvent.change(screen.getByLabelText('edit lock name'), { target: { value: 'cache' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save event' }));
    await waitFor(() => {
      const call = lensRunMock.mock.calls.find((c) => c[1] === 'updateLockEvent');
      expect(call).toBeTruthy();
      expect((call?.[2] as { id: string }).id).toBe('lt_test1');
      expect((call?.[2] as { holdMs: number }).holdMs).toBe(150);
      expect((call?.[2] as { lock: string }).lock).toBe('cache');
    });
    expect(await screen.findByLabelText('Edit event worker-test cache acquire')).toBeTruthy();
  });
});
