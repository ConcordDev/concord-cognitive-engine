// FIX-defense-007 scoped leg: Escape left the task edit form visible.
// Escape now dismisses it and returns focus to the Edit task button,
// matching Cancel.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRun(...args),
}));
vi.mock('@/components/viz', () => ({
  TimelineView: () => null,
}));

import { MissionPlanner } from '@/components/defense/MissionPlanner';

const PLAN = {
  tasks: [{
    id: 'task-1', name: 'Secure perimeter', phase: 'shaping', status: 'pending',
    dependsOn: [], owner: '', startOffset: 0, durationHours: 24, earliestStart: 0, finish: 24,
  }],
  phases: [], criticalPath: [], blocked: [], totalDurationHours: 24, completionPct: 0,
};

describe('defense task edit Escape', () => {
  beforeEach(() => {
    lensRun.mockReset();
    lensRun.mockImplementation(async (_domain: string, action: string) => {
      if (action === 'mission-plan') return { data: { ok: true, result: PLAN } };
      return { data: { ok: true, result: {} } };
    });
  });

  it('Escape dismisses the task edit and returns focus to Edit task', async () => {
    render(<MissionPlanner />);
    const editBtn = await screen.findByRole('button', { name: /edit task secure perimeter/i });
    fireEvent.click(editBtn);
    const nameInput = await screen.findByLabelText('Edit task name');
    fireEvent.keyDown(nameInput, { key: 'Escape' });
    expect(screen.queryByLabelText('Edit task name')).toBeNull();
    await vi.waitFor(() => expect(document.activeElement).toBe(editBtn));
  });
});
