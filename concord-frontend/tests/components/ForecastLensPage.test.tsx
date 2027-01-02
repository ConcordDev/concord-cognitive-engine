/**
 * Forecast lens — UX-state contract test.
 *
 * Pins the four canonical states of the Barograph's Outlook room against
 * the REAL forecast.recent / hourly / baro* wiring (mocked at the lensRun
 * boundary only — no network):
 *   1. loading  — role="status" while the drum winds
 *   2. error    — role="alert" + a Retry button that re-fetches
 *   3. empty    — "Blank drum" when recent returns forecast:null
 *   4. populated — renders the composed weather/ecology readings
 * plus a11y: the world input is labelled.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import React from 'react';

// lensRun is the only backend boundary — controlled per-test.
const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));

// Lens shell + chrome primitives → inert passthroughs (no KeyboardProvider in test).
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: vi.fn() }));
vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: React.PropsWithChildren) => React.createElement('div', null, children),
}));
vi.mock('@/components/lens/RecentMineCard', () => ({ RecentMineCard: () => null }));
vi.mock('@/components/lens/AutoActionStrip', () => ({ AutoActionStrip: () => null }));
vi.mock('@/components/lens/CrossLensRecentsPanel', () => ({ CrossLensRecentsPanel: () => null }));
vi.mock('@/components/lens/DepthBadge', () => ({ DepthBadge: () => null }));
// Child tab components — the now-tab test doesn't exercise them.
vi.mock('@/components/forecast/WeatherForecast', () => ({ WeatherForecast: () => null }));
vi.mock('@/components/forecast/MultiDayOutlook', () => ({ MultiDayOutlook: () => null }));
vi.mock('@/components/forecast/HourlyBreakdown', () => ({ HourlyBreakdown: () => null }));
vi.mock('@/components/forecast/RegionalForecast', () => ({ RegionalForecast: () => null }));
vi.mock('@/components/forecast/ForecastAccuracy', () => ({ ForecastAccuracy: () => null }));
vi.mock('@/components/forecast/ForecastArchive', () => ({ ForecastArchive: () => null }));
vi.mock('@/components/forecast/AlertSubscriptions', () => ({ AlertSubscriptions: () => null }));

import ForecastPage from '@/app/lenses/forecast/page';

const POPULATED = {
  window_hours: 24,
  weather: { kind: 'storm', confidence: 0.6, temperature_c: 1.5, humidity_pct: 82 },
  ecology: { ecosystem_score: 0.4, trend: 'rising', ecosystem_score_delta: 0 },
  factions: [],
  events: [],
  drift: null,
  composedAt: 1700000000,
};

const done = (result: unknown) => Promise.resolve({ data: { ok: true, result } });
// The outlook summary shows only over a drawn drum, so a populated forecast comes with its hourly trace.
const TRACE = [{ hour: 0, temperature_c: 1.5, confidence: 0.6 }, { hour: 1, temperature_c: 1.8, confidence: 0.6 }];
function script(recent: () => Promise<unknown>, breakdown: unknown[] = []) {
  lensRun.mockImplementation((spec: any) => (spec?.action === 'recent' ? recent()
    : spec?.action === 'hourly' ? done({ ok: true, breakdown }) : done({ ok: true })));
}

describe('forecast lens — four UX states (Outlook room)', () => {
  beforeEach(() => { lensRun.mockReset(); });

  it('shows a role=status loading state before data resolves', async () => {
    let resolve!: (v: unknown) => void;
    script(() => new Promise((r) => { resolve = r; }));
    render(<ForecastPage />);
    expect(screen.getByRole('status')).toBeTruthy();
    resolve({ data: { ok: true, result: { ok: true, forecast: null } } });
    await waitFor(() => expect(screen.queryByText(/Winding the drum/)).toBeNull());
  });

  it('renders the populated forecast when recent returns a forecast', async () => {
    script(() => done({ ok: true, worldId: 'concordia-hub', forecast: POPULATED }), TRACE);
    render(<ForecastPage />);
    await waitFor(() => expect(screen.getAllByText(/storm/i).length).toBeGreaterThan(0));
    fireEvent.click(screen.getByRole('button', { name: 'World outlook' }));
    expect(screen.getAllByText(/1\.5°C/).length).toBeGreaterThan(0);
    await waitFor(() => expect(document.body.textContent).toMatch(/Ecology: rising/i));
  });

  it('shows the blank drum when recent returns forecast:null', async () => {
    script(() => done({ ok: true, worldId: 'concordia-hub', forecast: null }));
    render(<ForecastPage />); fireEvent.click(await screen.findByRole('button', { name: 'World outlook' }));
    expect(await screen.findByText(/Blank drum/)).toBeTruthy();
  });

  it('shows a role=alert error with a Retry that re-fetches', async () => {
    let fail = true;
    script(() => (fail ? Promise.resolve({ data: { ok: false, error: 'no_db' } })
      : done({ ok: true, worldId: 'concordia-hub', forecast: POPULATED })), TRACE);
    render(<ForecastPage />); fireEvent.click(await screen.findByRole('button', { name: 'World outlook' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/could not be read just now/);
    expect(alert.textContent).not.toMatch(/no_db/);
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(screen.getAllByText(/storm/i).length).toBeGreaterThan(0);
    const recents = lensRun.mock.calls.filter(([s]: any[]) => s?.action === 'recent');
    expect(recents.length).toBe(2);
    expect(recents[1][0]).toMatchObject({ domain: 'forecast', input: { worldId: 'concordia-hub' }, inlineError: true });
  });

  it('labels the world input for a11y', async () => {
    script(() => done({ ok: true, forecast: null }));
    render(<ForecastPage />);
    expect(await screen.findByLabelText('Concord world')).toBeTruthy();
  });
});
