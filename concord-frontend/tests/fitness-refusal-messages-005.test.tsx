/**
 * FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
 * read-only to the fixer; this file is offered as the ticket's gate
 * evidence, not as a suite edit).
 *
 * FIX-fitness-005 — two silent-validation legs in the fitness lens.
 * The cure of record is B7's (PR #2616, on main): when PR #2602 was
 * rebased onto that main under desk hold GB-1633, B6's parallel cure
 * yielded to B7's in both components, and this gate was re-aligned to
 * assert B7's behaviour:
 *
 * (1) Distance: a negative distance used to reach the server and come
 *     back as the bare code "invalid_input". The panel now refuses it
 *     in the form, in words ("Distance must be 0 or more."), before
 *     any activity-create call is made.
 *
 * (2) HR zones: the server clamps age into 5-100 (and resting HR into
 *     30-120) before computing, and the panel never said so — age 3035
 *     quietly produced the age-100 zones. The panel now names the
 *     value actually used in a role="alert" line.
 *
 * On the pristine panels: case 1 submits the bad distance (no refusal
 * text); case 2 renders no alert. Both fail there.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const lensRunMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ lensRun: lensRunMock }));
vi.mock('@/components/viz/MapView', () => ({ MapView: () => null }));

import { StravaActivitiesPanel } from '@/components/fitness/StravaActivitiesPanel';
import { HeartRateZones } from '@/components/fitness/HeartRateZones';

const ZONES = [1, 2, 3, 4, 5].map((z) => ({
  zone: z, name: `Zone ${z}`, lowBpm: 90 + z, highBpm: 100 + z,
  pctOfMax: '50–60%', purpose: 'probe', weeklyMinutesTarget: 60, weeklyMinutesActual: 0,
}));

beforeEach(() => { lensRunMock.mockReset(); });

describe('FIX-fitness-005 — a negative distance is refused in words, client-side', () => {
  it('shows the refusal and never calls activity-create', async () => {
    lensRunMock.mockImplementation(async () => ({ data: { ok: true, result: { activities: [], totalDistanceKm: 0 } } }));
    render(<StravaActivitiesPanel />);
    fireEvent.click(await screen.findByRole('button', { name: /Log activity/ }));
    fireEvent.change(document.querySelector('#fitness-duration-min')!, { target: { value: '30' } });
    fireEvent.change(document.querySelector('#fitness-distance-km')!, { target: { value: '-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save activity' }));
    await waitFor(() => {
      expect(screen.getByText('Distance must be 0 or more.')).toBeTruthy();
    });
    const createCalls = lensRunMock.mock.calls.filter((c) => c[1] === 'activity-create');
    expect(createCalls.length).toBe(0);
  });
});

describe('FIX-fitness-005 — the HR-zones clamp is disclosed', () => {
  it('an out-of-range age renders the disclosure alert; an in-range age does not', async () => {
    lensRunMock.mockResolvedValue({ data: { result: { zones: ZONES } } });
    render(<HeartRateZones />);
    const ageInput = document.querySelector('#fitness-age')!;
    fireEvent.change(ageInput, { target: { value: '3035' } });
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('zones are calculated for age 100');
    });
    fireEvent.change(ageInput, { target: { value: '30' } });
    await waitFor(() => {
      expect(screen.queryByRole('alert')).toBeNull();
    });
  });
});
