// Ocean Tide Staff state contract (supersedes S3 keep-mounted views):
// fetched tide state lives in the TideStaff component, so switching
// rooms and back keeps the read waterline/gap without refetching.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
vi.mock('@/components/lens/LensShell', () => ({ LensShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('@/components/lens/NorthStarFrame', () => ({
  NorthStarFrame: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));

import OceanLensPage from '@/app/lenses/ocean/page';

const BOARD = {
  spots: [], sessions: [], alerts: [], byKind: {}, avgRating: null, ratedCount: 0,
  aisConfigured: false, counts: { spots: 0, sessions: 0, alerts: 0, alertsEnabled: 0 },
  note: 'Choose a NOAA station to read its tide — no station is assumed.',
};
const TIDE = {
  stationId: '8443970', units: 'metric', heightUnit: 'm', datum: 'MLLW',
  when: '2026-12-24T12:00:00.000Z', fetchedAt: '2026-12-24T12:01:00.000Z',
  observed: [{ time: '2026-12-24T12:00:00.000Z', height: 3.0 }],
  predictions: [
    { time: '2026-12-24T06:00:00.000Z', height: 0.5, type: 'low' },
    { time: '2026-12-24T12:18:00.000Z', height: 2.8, type: 'high' },
  ],
  latestObserved: { time: '2026-12-24T12:00:00.000Z', height: 3.0 },
  predictedAtLatest: 2.79, gap: 0.21,
  nextHigh: { time: '2026-12-24T12:18:00.000Z', height: 2.8, type: 'high' },
  nextLow: null, observedUnavailable: false, predictionUnavailable: false,
  source: 'NOAA CO-OPS Tides & Currents', basis: 'interpolation labelled', note: 'separate products',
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

describe('Tide Staff — fetched tide state survives room switches', () => {
  it('read waterline and gap remain after Logbook and back', async () => {
    render(<OceanLensPage />);
    fireEvent.change(await screen.findByLabelText('NOAA station ID'), { target: { value: '8443970' } });
    fireEvent.click(screen.getByRole('button', { name: 'Read tide' }));
    await screen.findByText(/0\.21 m above prediction/);
    fireEvent.click(screen.getByRole('button', { name: 'Logbook' }));
    expect(await screen.findByText(/Spots \(0\)/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Tides' }));
    expect(await screen.findByText(/0\.21 m above prediction/)).toBeTruthy();
    expect(screen.getByText(/Next high 2\.8 m/)).toBeTruthy();
  });
});
