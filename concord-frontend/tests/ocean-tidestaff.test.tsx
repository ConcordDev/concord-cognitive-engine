/// <reference types="@testing-library/jest-dom/vitest" />
// Ocean The Tide Staff (approved look 2026-12-22 11:08 ET).
// Rooms once, gap agrees, AIS honest, no invented harbour/vessels.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
import { TideStaff } from '@/components/ocean/TideStaff';

const BOARD = {
  spots: [], sessions: [], alerts: [], byKind: {}, avgRating: null, ratedCount: 0,
  aisConfigured: false,
  counts: { spots: 0, sessions: 0, alerts: 0, alertsEnabled: 0 },
  note: 'Choose a NOAA station to read its tide — no station is assumed. Live vessels need an AIS feed configured on the server; until then no vessel count is shown.',
};
const TIDE = {
  stationId: '8443970', units: 'metric', heightUnit: 'm', datum: 'MLLW',
  when: '2026-12-24T12:00:00.000Z', fetchedAt: '2026-12-24T12:01:00.000Z',
  observed: [
    { time: '2026-12-24T11:48:00.000Z', height: 2.85 },
    { time: '2026-12-24T12:00:00.000Z', height: 3.0 },
  ],
  predictions: [
    { time: '2026-12-24T06:00:00.000Z', height: 0.5, type: 'low' },
    { time: '2026-12-24T12:18:00.000Z', height: 2.8, type: 'high' },
    { time: '2026-12-24T18:30:00.000Z', height: 0.4, type: 'low' },
  ],
  latestObserved: { time: '2026-12-24T12:00:00.000Z', height: 3.0 },
  predictedAtLatest: 2.79, gap: 0.21,
  nextHigh: { time: '2026-12-24T12:18:00.000Z', height: 2.8, type: 'high' },
  nextLow: { time: '2026-12-24T18:30:00.000Z', height: 0.4, type: 'low' },
  observedUnavailable: false, predictionUnavailable: false,
  source: 'NOAA CO-OPS Tides & Currents',
  basis: 'Solid waterline = NOAA observed readings. Dashed prediction joins NOAA high/low extremes; interpolation labelled.',
  note: 'Observed and predicted are separate NOAA products.',
};

beforeEach(() => {
  localStorage.clear();
  lensRun.mockReset();
  lensRun.mockImplementation(async (...args: unknown[]) => {
    const spec = args[0] as any;
    const action = typeof spec === 'string' ? args[1] : spec.action;
    if (action === 'staff-board') return { data: { ok: true, result: BOARD } };
    if (action === 'staff-tide') return { data: { ok: true, result: TIDE } };
    return { data: { ok: true, result: { note: 'Done.', board: BOARD } } };
  });
});

describe('ocean tide staff', () => {
  it('rooms once, empty staff honest, no invented harbour or vessels', async () => {
    render(<TideStaff />);
    await screen.findByText(/No station chosen/);
    for (const tab of ['Tides', 'Waves & Water', 'Live Vessels', 'Logbook', 'Alerts']) {
      expect(screen.getAllByRole('button', { name: tab })).toHaveLength(1);
    }
    expect(screen.getByText(/no waterline invented/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/Port Isaac|12 vessels|9455517|44013/);
  });

  it('read tide: observed headline, gap above prediction, next high/low agree', async () => {
    render(<TideStaff />);
    fireEvent.change(await screen.findByLabelText('NOAA station ID'), { target: { value: '8443970' } });
    fireEvent.change(screen.getByLabelText('Station name'), { target: { value: 'Boston TEST' } });
    fireEvent.click(screen.getByRole('button', { name: 'Read tide' }));
    await screen.findByText(/0\.21 m above prediction/);
    expect(screen.getByText(/observed at/)).toBeTruthy();
    expect(screen.getAllByText(/3 m/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Next high 2\.8 m/)).toBeTruthy();
    expect(screen.getByText(/Next low 0\.4 m/)).toBeTruthy();
    expect(screen.getByText(/interpolation labelled/)).toBeTruthy();
  });

  it('hardening: every call inlineError, raw codes humanised, legacy named', async () => {
    lensRun.mockImplementation(async (...args: unknown[]) => {
      const spec = args[0] as any;
      const action = typeof spec === 'string' ? args[1] : spec.action;
      if (action === 'staff-board') return { data: { ok: true, result: { ...BOARD, legacyReconciled: ['spot spot_old: lat clamped to -90–90'] } } };
      if (action === 'spot-add') return { data: { ok: false, error: 'invalid_input' } };
      return { data: { ok: true, result: { note: 'Done.', board: BOARD } } };
    });
    render(<TideStaff />);
    expect(await screen.findByText(/legacy record issue/i)).toBeTruthy();
    expect(lensRun.mock.calls.every((c: any[]) => typeof c[0] === 'object' && c[0].inlineError === true)).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Logbook' }));
    fireEvent.change(await screen.findByLabelText(/Spot name/i), { target: { value: 'Pier TEST' } });
    fireEvent.click(screen.getByRole('button', { name: /Add spot/i }));
    expect(await screen.findByText(/nothing was saved/i)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/invalid_input/);
  });

  it('surf missing data: honest no-score, never a fabricated poor score', async () => {
    lensRun.mockImplementation(async (...args: unknown[]) => {
      const spec = args[0] as any;
      const action = typeof spec === 'string' ? args[1] : spec.action;
      if (action === 'staff-board') return { data: { ok: true, result: BOARD } };
      if (action === 'surf-score') return { data: { ok: true, result: {
        status: 'NOT_COMPUTED', score: null, rating: null,
        missingInputs: ['swell height', 'wind speed'],
        components: { swellHeightM: null, swellPeriodS: null, windWaveHeightM: null, windSpeedKmh: null },
        message: 'Surf score not computed — Open-Meteo returned no swell height, wind speed for these coordinates. No score is shown in place of missing data.',
        source: 'open-meteo',
      } } };
      return { data: { ok: true, result: { note: 'Done.', board: BOARD } } };
    });
    render(<TideStaff />);
    fireEvent.click(await screen.findByRole('button', { name: 'Waves & Water' }));
    fireEvent.change(await screen.findByLabelText('Forecast latitude'), { target: { value: '10.1' } });
    fireEvent.change(screen.getByLabelText('Forecast longitude'), { target: { value: '20.2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Score these coordinates' }));
    expect(await screen.findByText(/Surf score not computed/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/\/100|poor|0\.0m swell/);
  });

  it('live vessels: AIS not connected, no count shown', async () => {
    render(<TideStaff />);
    fireEvent.click(await screen.findByRole('button', { name: 'Live Vessels' }));
    expect(await screen.findByText(/AIS feed not connected yet — live positions unavailable/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/\d+ vessels (nearby|reported)/);
  });
});
