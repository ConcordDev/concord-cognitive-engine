// ocean-batch1-repairs.test.tsx — Pair 2 Batch 1, Ocean repairs (B11).
//
// S1 — the Marine Forecast tab gains its Current conditions block:
// on Get, the tab resolves the nearest NOAA water-level station to
// the entered coordinates (noaa-stations) and renders its latest
// observed level (noaa-water-level), GMT-labelled. A failed
// conditions read renders as words in the block — the block never
// silently does not exist (the filed failure was 0-of-4 renders with
// no error text).
// F8 (labelling remainder) — the Tide Predictions panel labels its
// GMT times; the top panel labels its station-local times.
// S4 (remainder) — the station panel's standing value is bound: the
// NOAA station ID input mounts holding 9414290, so the first Analyze
// sends the station the panel displays.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const stub = vi.hoisted(() => ({
  waterLevelOk: true,
  calls: [] as string[],
}));

vi.mock('@/lib/api/client', () => ({
  lensRun: async (_domain: string, action: string, input: Record<string, unknown>) => {
    stub.calls.push(action);
    if (action === 'marine-forecast') {
      return { data: { ok: true, result: {
        lat: input.lat, lon: input.lon, hours: 48, units: { wave_height: 'm' },
        series: [{ time: '2026-12-02T00:00', waveHeight: 0.3, wavePeriod: 5, swellHeight: 0.2, swellPeriod: 7, windWaveHeight: 0.1, seaSurfaceTemp: 9 }],
        peakWaveHeight: 0.3,
      } } };
    }
    if (action === 'noaa-stations') {
      return { data: { ok: true, result: { stations: [
        { id: '9414290', name: 'San Francisco', state: 'CA', latitude: 37.806, longitude: -122.465 },
        { id: '8443970', name: 'Boston', state: 'MA', latitude: 42.354, longitude: -71.050 },
      ], count: 2 } } };
    }
    if (action === 'noaa-water-level') {
      if (!stub.waterLevelOk) return { data: { ok: false, error: 'noaa tides unreachable: fetch failed' } };
      expect(input.stationId).toBe('8443970'); // nearest to 42.36 / -71.05
      return { data: { ok: true, result: {
        stationId: '8443970', datum: 'MLLW',
        latest: { time: '2026-12-02 11:24', waterLevel: 2.902, sigma: 0.009, flags: '0,0,0,0' },
        readings: [], count: 0,
      } } };
    }
    if (action === 'spot-list') return { data: { ok: true, result: { spots: [] } } };
    return { data: { ok: false, error: `unstubbed ${action}` } };
  },
  apiHelpers: { lens: { runDomain: async () => ({ data: { ok: false, error: 'not used here' } }) } },
  api: { post: async () => ({ data: { ok: false } }) },
}));

vi.mock('@/components/viz', () => ({ ChartKit: () => null }));
vi.mock('@/components/dtu/SaveAsDtuButton', () => ({ SaveAsDtuButton: () => null }));

import { LiveMarinePanel } from '@/components/ocean/LiveMarinePanel';
import { TidePredictions } from '@/components/ocean/TidePredictions';
import { TidalSalinityPanel } from '@/components/ocean/TidalSalinityPanel';

function wrap(node: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{node}</QueryClientProvider>);
}

describe('S1 — the Current conditions block lands with the forecast', () => {
  beforeEach(() => { stub.waterLevelOk = true; stub.calls = []; });

  it('renders the nearest station latest observed level, GMT-labelled', async () => {
    wrap(<LiveMarinePanel />);
    fireEvent.change(screen.getByPlaceholderText('e.g. 37.7'), { target: { value: '42.36' } });
    fireEvent.change(screen.getByPlaceholderText('e.g. -122.5'), { target: { value: '-71.05' } });
    fireEvent.click(screen.getByRole('button', { name: /Get marine forecast/ }));
    expect(await screen.findByText(/Current conditions · NOAA CO-OPS observed water level/)).toBeTruthy();
    expect(await screen.findByText(/Boston \(8443970\)/)).toBeTruthy();
    expect(await screen.findByText(/2\.90 m/)).toBeTruthy();
    expect(await screen.findByText(/MLLW at 2026-12-02 11:24 GMT/)).toBeTruthy();
    expect(stub.calls).toContain('noaa-stations');
    expect(stub.calls).toContain('noaa-water-level');
  });

  it('a failed conditions read renders as words, never as silence', async () => {
    stub.waterLevelOk = false;
    wrap(<LiveMarinePanel />);
    fireEvent.change(screen.getByPlaceholderText('e.g. 37.7'), { target: { value: '42.36' } });
    fireEvent.change(screen.getByPlaceholderText('e.g. -122.5'), { target: { value: '-71.05' } });
    fireEvent.click(screen.getByRole('button', { name: /Get marine forecast/ }));
    expect(await screen.findByText(/Current conditions unavailable for Boston \(8443970\)/)).toBeTruthy();
  });
});

describe('F8 — surfaces that print a tide time label their zone', () => {
  it('the Tide Predictions panel labels its times GMT', () => {
    wrap(<TidePredictions />);
    expect(screen.getByText(/Prediction times are GMT/)).toBeTruthy();
  });
});

describe('S4 — the station field standing value is bound', () => {
  it('the NOAA station ID input mounts holding 9414290', () => {
    wrap(<TidalSalinityPanel />);
    const input = screen.getByPlaceholderText('9414290') as HTMLInputElement;
    expect(input.value).toBe('9414290');
  });
});
