/**
 * FIX-strategic-adds-007: removing a planner task must confirm first.
 * One click on the planner Remove control must NOT delete the task —
 * it arms ("Remove?" + "Keep"); only the second click removes it.
 * Pristine: one click removes the task with no confirmation.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { FocusToolkit } from '@/components/attention/FocusToolkit';
import { lensRun } from '@/lib/api/client';

vi.mock('@/lib/api/client', () => ({ lensRun: vi.fn() }));
// The analytics charts are not the unit under test; stub them so the
// pin never loads recharts in jsdom.
vi.mock('@/components/viz', () => ({ ChartKit: () => null }));

const mockedLensRun = vi.mocked(lensRun);

interface TaskRow {
  id: string;
  name: string;
  startMinute: number;
  durationMinutes: number;
  priority: number;
  color: string;
  done: boolean;
}

const TASK: TaskRow = {
  id: 'task-1',
  name: 'Write report draft',
  startMinute: 540,
  durationMinutes: 60,
  priority: 1,
  color: '#6366f1',
  done: false,
};

const BLOCK = {
  id: 'block-1',
  date: '2026-12-08',
  startMinute: 600,
  durationMinutes: 90,
  endMinute: 690,
  title: 'Focus',
};

const DISTRACTION = {
  id: 'dx-1',
  source: 'Phone',
  kind: 'notification',
  durationMinutes: 5,
  note: null,
  loggedAt: '2026-12-08T10:00:00.000Z',
};

let tasks: TaskRow[] = [];

function plannerDay() {
  return {
    day: { date: '2026-12-08', dayStartMinute: 480, dayEndMinute: 1200, tasks },
    plannedMinutes: 60,
    capacityMinutes: 480,
    remainingMinutes: 420,
    overbooked: false,
  };
}

function distractionSummary() {
  return {
    total: 1,
    todayCount: 1,
    lostMinutes: 5,
    byKind: { notification: 1 },
    topSources: [{ source: 'Phone', count: 1 }],
    recent: [DISTRACTION],
  };
}

function callsFor(action: string) {
  return mockedLensRun.mock.calls.filter(([, a]) => a === action);
}

beforeEach(() => {
  tasks = [{ ...TASK }];
  mockedLensRun.mockReset();
  mockedLensRun.mockImplementation(async (...args: unknown[]) => {
    const action = args[1] as string | undefined;
    const input = (args[2] as Record<string, unknown> | undefined) ?? {};
    switch (action) {
      case 'plannerGet':
        return { data: { ok: true, result: plannerDay(), error: null } };
      case 'plannerRemoveTask':
        tasks = tasks.filter((t) => t.id !== (input.taskId as string));
        return { data: { ok: true, result: { removed: true }, error: null } };
      case 'calendarBlocks':
        return { data: { ok: true, result: { blocks: [BLOCK] }, error: null } };
      case 'calendarRelease':
        return { data: { ok: true, result: { released: true }, error: null } };
      case 'distractionSummary':
        return { data: { ok: true, result: distractionSummary(), error: null } };
      case 'distractionDelete':
        return { data: { ok: true, result: { deleted: true }, error: null } };
      default:
        return { data: { ok: true, result: null, error: null } };
    }
  });
});

describe('FIX-strategic-adds-007 planner task remove', () => {
  it('first click arms without removing; second click removes', async () => {
    render(<FocusToolkit />);
    await waitFor(() => expect(screen.getByText('Write report draft')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Remove task' }));
    // Armed, not removed: the task still stands and a confirmation shows.
    expect(screen.getByText('Write report draft')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove?' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Keep' })).toBeInTheDocument();
    expect(callsFor('plannerRemoveTask')).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'Remove?' }));
    await waitFor(() => expect(screen.queryByText('Write report draft')).not.toBeInTheDocument());
    expect(callsFor('plannerRemoveTask')).toHaveLength(1);
    expect(callsFor('plannerRemoveTask')[0][2]).toEqual(
      expect.objectContaining({ taskId: 'task-1' }),
    );
  });

  it('Keep cancels without removing', async () => {
    render(<FocusToolkit />);
    await waitFor(() => expect(screen.getByText('Write report draft')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Remove task' }));
    expect(screen.getByRole('button', { name: 'Remove?' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(screen.queryByRole('button', { name: 'Remove?' })).not.toBeInTheDocument();
    expect(screen.getByText('Write report draft')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove task' })).toBeInTheDocument();
    expect(callsFor('plannerRemoveTask')).toHaveLength(0);
  });

  it('neighbour: focus-block release still two-steps', async () => {
    render(<FocusToolkit />);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Release block' })).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Release block' }));
    expect(screen.getByRole('button', { name: 'Release?' })).toBeInTheDocument();
    expect(callsFor('calendarRelease')).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'Release?' }));
    await waitFor(() => expect(callsFor('calendarRelease')).toHaveLength(1));
    expect(screen.queryByRole('button', { name: 'Release?' })).not.toBeInTheDocument();
  });

  it('neighbour: distraction delete still two-steps via StickyDeleteConfirm', async () => {
    render(<FocusToolkit />);
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Delete distraction Phone' }),
      ).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Delete distraction Phone' }));
    expect(
      screen.getByRole('button', { name: 'Confirm delete distraction' }),
    ).toBeInTheDocument();
    expect(callsFor('distractionDelete')).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'Confirm delete distraction' }));
    await waitFor(() => expect(callsFor('distractionDelete')).toHaveLength(1));
  });
});
