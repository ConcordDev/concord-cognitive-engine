/**
 * Panels that need an account say so in plain words to a visitor, keep saying
 * "failed" for a real failure, and show the reading when there is one.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';

const mock = vi.hoisted(() => ({ post: vi.fn(), lensRun: vi.fn(), aqi: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ api: { post: mock.post }, lensRun: mock.lensRun }));
vi.mock('@/hooks/useAqiData', () => ({ useAqiData: mock.aqi }));

import { AQIPanel } from '@/components/eco/AQIPanel';
import { WeatherRadar } from '@/components/eco/WeatherRadar';
import { StravaDashboardPanel } from '@/components/fitness/StravaDashboardPanel';
import { GUEST_BLOCKED_MESSAGE } from '@/lib/guest-bridge';
import { GuestProvider } from '@/lib/guest';

const visit = (ui: ReactNode) => render(<GuestProvider value>{ui}</GuestProvider>);
beforeEach(() => { mock.post.mockReset(); mock.lensRun.mockReset(); mock.aqi.mockReset(); });

describe('air quality', () => {
  const base = { data: null, loading: false, locating: false, error: null, refresh: vi.fn(), lastFetchedAt: null };
  it('tells a visitor to sign up, and a member what failed', () => {
    mock.aqi.mockReturnValue({ ...base, error: GUEST_BLOCKED_MESSAGE });
    const { unmount } = visit(<AQIPanel />);
    expect(screen.getByRole('alert')).toHaveTextContent('Sign up to see the air quality where you are.');
    unmount();
    mock.aqi.mockReturnValue({ ...base, error: 'station offline' });
    render(<AQIPanel />);
    expect(screen.getByRole('alert')).toHaveTextContent('AQI failed: station offline');
  });
  it('shows the reading with its source, and refreshes on request', () => {
    const refresh = vi.fn();
    mock.aqi.mockReturnValue({ ...base, refresh, lastFetchedAt: 1767225600000, data: { aqi: 41.6, category: 'good', recommendation: 'Fine to be outside.', lat: 40.71, lng: -74, pm25: 9.44, pm10: 12, o3: 30, no2: 8, so2: 1, co: 0.2, source: 'Open-Meteo' } });
    render(<AQIPanel />);
    expect(screen.getByText('42')).toBeInTheDocument();
    expect(screen.getByText('9.4')).toBeInTheDocument();
    expect(screen.getByText(/Source: Open-Meteo/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh air quality reading' }));
    expect(refresh).toHaveBeenCalledOnce();
  });
});

describe('weather', () => {
  const at = { lat: 40.71, lng: -74 };
  it('tells a visitor to sign up', async () => {
    mock.post.mockRejectedValue(new Error(GUEST_BLOCKED_MESSAGE));
    visit(<WeatherRadar {...at} />);
    expect(await screen.findByText('Sign up to see the forecast where you are.')).toBeInTheDocument();
  });
  it('names a source that refused', async () => {
    mock.post.mockResolvedValue({ data: { result: { ok: false, error: 'source unreachable' } } });
    render(<WeatherRadar {...at} />);
    expect(await screen.findByText('Failed to load weather: source unreachable')).toBeInTheDocument();
  });
  it('shows the forecast it was sent, for the place asked about', async () => {
    mock.post.mockResolvedValue({ data: { result: {
      current: { temperature: 11.6, feelsLike: 9.2, humidity: 71, windSpeed: 14.4, windDirection: 200, precipitationMm: 0.4, weatherCode: 61, isDay: true },
      daily: [{ date: '2026-12-24', high: 12.4, low: 3.6, precipitationMm: 4, precipitationProbability: 80, windSpeedMax: 20, weatherCode: 71, uvIndex: 1.6 }],
      hourly: [], location: { ...at, label: 'New York' }, alerts: [{ event: 'Wind advisory', severity: 'minor', description: 'Gusts to 60 km/h' }],
    } } });
    render(<WeatherRadar {...at} />);
    expect(await screen.findByText('12°C')).toBeInTheDocument();
    expect(screen.getByText('Light rain')).toBeInTheDocument();
    expect(screen.getByText('New York')).toBeInTheDocument();
    expect(screen.getByText('Wind advisory')).toBeInTheDocument();
    expect(screen.getByText('80%')).toBeInTheDocument();
    expect(mock.post).toHaveBeenCalledWith('/api/lens/run', { domain: 'eco', action: 'weather-forecast', input: at });
  });
});

describe('fitness at a glance', () => {
  const week = { week: { activities: 3, distanceKm: 21.5, durationSec: 5400, elevationGainM: 310, relativeEffort: 88 }, trainingLoad: { fitness: 40, fatigue: 52, form: -12 }, goals: { total: 4, completed: 1 }, gear: { tracked: 2, needReplacement: 1 }, totals: { activities: 60, distanceKm: 512 } };
  it('offers a visitor an account instead of a Retry that cannot work', async () => {
    mock.lensRun.mockResolvedValue({ data: { ok: false, error: GUEST_BLOCKED_MESSAGE } });
    visit(<StravaDashboardPanel />);
    expect(await screen.findByRole('link', { name: 'Create a free account' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });
  it('lets a member retry a real failure, then shows the week', async () => {
    mock.lensRun.mockResolvedValueOnce({ data: { ok: false, error: 'store busy' } }).mockResolvedValueOnce({ data: { ok: true, result: week } });
    render(<StravaDashboardPanel />);
    expect(await screen.findByRole('alert')).toHaveTextContent('store busy');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('21.5 km')).toBeInTheDocument();
    expect(screen.getByText('1h 30m')).toBeInTheDocument();
    expect(screen.getByText('2 tracked · 1 need replacing')).toBeInTheDocument();
  });
  it('says so when nothing is logged yet', async () => {
    mock.lensRun.mockResolvedValue({ data: { ok: true, result: { ...week, totals: { activities: 0, distanceKm: 0 } } } });
    render(<StravaDashboardPanel />);
    await waitFor(() => expect(screen.getByText(/No activities logged yet/)).toBeInTheDocument());
  });
});
