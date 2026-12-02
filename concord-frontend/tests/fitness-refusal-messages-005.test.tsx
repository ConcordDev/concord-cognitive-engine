/**
 * FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
 * read-only to the fixer; this file is offered as the ticket's gate
 * evidence, not as a suite edit).
 *
 * FIX-fitness-005 — two silent-validation legs in the fitness lens:
 *
 * (1) Distance: the server refuses activity-create with a sentence
 *     ("distanceKm must be a number of kilometres from 0 to 1000")
 *     carried on lensRun's `message` field, but StravaActivitiesPanel's
 *     submit rendered only `r.data?.error` — the raw code
 *     'invalid_input'. The submit now prefers the carried message.
 *
 * (2) HR zones age: the server clamps age into 5-100 before computing
 *     (fitness.js hr-zones) and the panel never said so — age 3035
 *     quietly produced the age-100 zones. HeartRateZones now names the
 *     clamp in a role="note" line whenever the typed age is outside
 *     the input's own declared 5-100 range.
 *
 * On the pristine panels: case 1 shows 'invalid_input' instead of the
 * sentence; case 2 renders no note. Both fail there.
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

describe('FIX-fitness-005 — the activity submit surfaces the server sentence', () => {
  it('shows the carried message, not the raw invalid_input code', async () => {
    lensRunMock.mockImplementation(async (_d: string, action: string) => {
      if (action === 'activity-create') {
        return { data: { ok: false, error: 'invalid_input', field: 'distanceKm', reason: 'out_of_range', message: 'distanceKm must be a number of kilometres from 0 to 1000' } };
      }
      return { data: { ok: true, result: { activities: [], totalDistanceKm: 0 } } };
    });
    render(<StravaActivitiesPanel />);
    fireEvent.click(await screen.findByRole('button', { name: /Log activity/ }));
    fireEvent.change(document.querySelector('#fitness-duration-min')!, { target: { value: '30' } });
    fireEvent.change(document.querySelector('#fitness-distance-km')!, { target: { value: '-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save activity' }));
    await waitFor(() => {
      expect(screen.getByText('distanceKm must be a number of kilometres from 0 to 1000')).toBeTruthy();
    });
    expect(screen.queryByText('invalid_input')).toBeNull();
  });
});

describe('FIX-fitness-005 — the HR-zones age clamp is named', () => {
  it('an out-of-range age renders the clamp note; an in-range age does not', async () => {
    lensRunMock.mockResolvedValue({ data: { result: { zones: ZONES } } });
    render(<HeartRateZones />);
    const ageInput = document.querySelector('#fitness-age')!;
    fireEvent.change(ageInput, { target: { value: '3035' } });
    await waitFor(() => {
      expect(screen.getByRole('note').textContent).toContain('computed for age 100');
    });
    fireEvent.change(ageInput, { target: { value: '30' } });
    await waitFor(() => {
      expect(screen.queryByRole('note')).toBeNull();
    });
  });
});
