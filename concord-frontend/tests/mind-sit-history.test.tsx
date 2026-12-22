// Past sits: lists what was logged, asks before removing, and says so when a
// removal fails. Habits and goals open on their own in Fitness.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const lensRun = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ lensRun }));

import { SitHistory } from '@/components/mind/SitHistory';
import { WellnessSection } from '@/components/wellness/WellnessSection';

const sit = { id: 's1', type: 'meditation', title: 'Evening sit', notes: 'calmer after', durationMin: 12, date: '2026-12-20' };
const deletes = () => lensRun.mock.calls.filter((c) => c[1] === 'session-delete');

describe('SitHistory', () => {
  let rows: typeof sit[];
  let refuse: boolean;
  beforeEach(() => {
    rows = [sit]; refuse = false;
    lensRun.mockReset().mockImplementation(async (_d: string, action: string) => {
      if (action === 'session-delete') {
        if (refuse) return { data: { ok: false, error: 'session not found' } };
        rows = [];
        return { data: { ok: true, result: {} } };
      }
      return { data: { ok: true, result: { sessions: rows } } };
    });
  });

  it('shows each sit and removes one only after asking', async () => {
    const onChange = vi.fn();
    render(<SitHistory onChange={onChange} />);
    expect(await screen.findByText('Evening sit · 12 min')).toBeInTheDocument();
    expect(screen.getByText('calmer after')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Evening sit on 2026-12-20' }));
    expect(deletes()).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(await screen.findByText(/No sits logged yet/)).toBeInTheDocument();
    expect(deletes()[0]).toEqual(['mental-health', 'session-delete', { id: 's1' }]);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('keeps the sit on screen when the removal is refused', async () => {
    refuse = true;
    const onChange = vi.fn();
    render(<SitHistory onChange={onChange} />);
    fireEvent.click(await screen.findByRole('button', { name: /^Remove Evening sit/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('session not found');
    expect(screen.getByText('Evening sit · 12 min')).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('Habits and goals in Fitness', () => {
  it('opens on habits and offers only the two views asked for', async () => {
    lensRun.mockReset().mockResolvedValue({ data: { ok: true, result: {} } });
    render(<WellnessSection tabs={['habits', 'goals']} title="Habits and goals" />);
    expect(screen.getByText('Habits and goals')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('No habits yet.')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Mood' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Goals' }));
    expect(screen.getByText('No goals set.')).toBeInTheDocument();
  });
});
