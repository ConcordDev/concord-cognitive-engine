/**
 * FIX-fitness-012 (leg 1) — the stat/Quick Actions header was identical
 * on every coach view (HRZones, AIPlan, Finish, Log, Recovery…), because
 * the CRM stat grid + Quick Actions rendered unconditionally for every
 * coaching tab. The cure scopes the CRM dashboard to the CRM tabs and
 * gives each training tab a per-view header (CoachViewHeader) drawn
 * from that view's own data.
 *
 * Pins (CoachViewHeader, exported from FitnessApp.tsx):
 *   1. The Recovery header shows that view's own data (latest
 *      recovery / sleep / HRV), not the CRM stats.
 *   2. The Log header shows that view's own data (workouts / sets /
 *      last workout) — and it DIFFERS from the Recovery header.
 *   3. The HRZones header shows Max HR / Zones / Resting HR.
 *   4. The AIPlan header shows the saved-plan count (from the
 *      Programs the plans are saved as — there is no server list of
 *      AI plans, so the header counts them, it does not invent one).
 *   5. Feed has no summary data, so it renders no stat header.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import React from 'react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
  apiHelpers: { lens: { runDomain: vi.fn() } },
  api: { post: vi.fn(() => Promise.resolve({ data: { ok: true } })) },
}));

// The header lives in FitnessApp.tsx; the heavy app shell is not
// rendered here — only the exported header component.
import { CoachViewHeader } from '@/components/fitness/FitnessApp';

describe('CoachViewHeader (FIX-fitness-012)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    lensRunMock.mockImplementation(async ({ action }: { action: string; input?: Record<string, unknown> }) => {
      if (action === 'workout-list') {
        return { data: { ok: true, result: { workouts: [
          { id: 'w2', title: 'Leg day', startedAt: '2026-12-07T10:00:00Z', exercises: [{ id: 'e1', name: 'Squat', sets: [{ reps: 5, weight: 100, done: true }, { reps: 5, weight: 100, done: true }] }] },
          { id: 'w1', title: 'Push day', startedAt: '2026-12-06T10:00:00Z', exercises: [{ id: 'e2', name: 'Bench', sets: [{ reps: 8, weight: 60, done: true }] }] },
        ] } } };
      }
      if (action === 'hr-zones') {
        return { data: { ok: true, result: { zones: [{ zone: 1 }, { zone: 2 }, { zone: 3 }, { zone: 4 }, { zone: 5 }], maxHr: 187, restingHr: 60, method: 'tanaka' } } };
      }
      if (action === 'recovery-history') {
        return { data: { ok: true, result: { days: [
          { date: '2026-12-07', recoveryScore: 70, sleepDurationHours: 6, sleepQualityPct: 80, restingHr: 60, hrv: 50, strainYesterday: 10 },
          { date: '2026-12-08', recoveryScore: 82, sleepDurationHours: 7.5, sleepQualityPct: 85, restingHr: 58, hrv: 62, strainYesterday: 12 },
        ] } } };
      }
      if (action === 'activity-summary') {
        return { data: { ok: true, result: { days: [
          { date: '2026-12-08', moveCalories: 400, moveGoal: 500, exerciseMinutes: 30, exerciseGoal: 30, standHours: 10, standGoal: 12, steps: 8000, stepsGoal: 10000 },
        ] } } };
      }
      if (action === 'route-list') {
        return { data: { ok: true, result: { routes: [{ id: 'r1', name: 'River loop', distanceKm: 5 }, { id: 'r2', name: 'Hill climb', distanceKm: 12 }], count: 2 } } };
      }
      return { data: { ok: false, error: 'unknown action' } };
    });
  });

  it('the Recovery header shows that view’s own data, not the CRM stats', async () => {
    render(<CoachViewHeader activeTab="Recovery" programCount={2} workoutCount={2} />);
    await waitFor(() => expect(screen.getByText('Latest recovery')).toBeTruthy());
    expect(screen.getByText('82%')).toBeTruthy();
    expect(screen.getByText('Sleep')).toBeTruthy();
    expect(screen.getByText('7.5h')).toBeTruthy();
    expect(screen.getByText('HRV')).toBeTruthy();
    expect(screen.getByText('62 ms')).toBeTruthy();
    // The CRM dashboard must not appear here.
    expect(screen.queryByText('Active Clients')).toBeNull();
    expect(screen.queryByText('Class Revenue')).toBeNull();
  });

  it('the Log header shows that view’s own data — and it differs from Recovery', async () => {
    const { rerender } = render(<CoachViewHeader activeTab="Recovery" programCount={2} workoutCount={2} />);
    await waitFor(() => expect(screen.getByText('Latest recovery')).toBeTruthy());
    rerender(<CoachViewHeader activeTab="Log" programCount={2} workoutCount={2} />);
    await waitFor(() => expect(screen.getByText('Workouts logged')).toBeTruthy());
    expect(screen.getByText('Total sets')).toBeTruthy();
    expect(screen.getByText('Last workout')).toBeTruthy();
    // The Recovery stats are gone; the Log stats are different figures.
    expect(screen.queryByText('Latest recovery')).toBeNull();
    expect(screen.queryByText('82%')).toBeNull();
    expect(screen.queryByText('HRV')).toBeNull();
  });

  it('the HRZones header shows Max HR / Zones / Resting HR', async () => {
    render(<CoachViewHeader activeTab="HRZones" programCount={2} workoutCount={2} />);
    await waitFor(() => expect(screen.getByText('Max HR')).toBeTruthy());
    expect(screen.getByText('187 bpm')).toBeTruthy();
    expect(screen.getByText('Zones')).toBeTruthy();
    expect(screen.getByText('Resting HR')).toBeTruthy();
    expect(screen.getByText('60 bpm')).toBeTruthy();
  });

  it('the AIPlan header counts the saved plans (Programs), it does not invent a list', async () => {
    render(<CoachViewHeader activeTab="AIPlan" programCount={2} workoutCount={5} />);
    await waitFor(() => expect(screen.getByText('Saved plans')).toBeTruthy());
    expect(screen.getByText('2')).toBeTruthy();
    expect(screen.getByText('5')).toBeTruthy();
    expect(screen.getByText('AI plan')).toBeTruthy();
    // No server call is made for AI plans (there is no list action).
    expect(lensRunMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ action: 'workout-plan-generate' }),
    );
  });

  it('Feed has no summary data, so it renders no stat header', async () => {
    const { container } = render(<CoachViewHeader activeTab="Feed" programCount={2} workoutCount={2} />);
    await waitFor(() => expect(lensRunMock).not.toHaveBeenCalled());
    expect(container.querySelector('[data-testid="coach-view-header"]')).toBeNull();
  });
});
