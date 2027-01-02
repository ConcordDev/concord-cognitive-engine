/**
 * Panels that need an account say so in plain words to a visitor, keep saying
 * "failed" for a real failure, and show the reading when there is one.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';

const mock = vi.hoisted(() => ({ post: vi.fn(), lensRun: vi.fn(), aqi: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ api: { post: mock.post }, lensRun: mock.lensRun }));
vi.mock('@/hooks/useAqiData', () => ({ useAqiData: mock.aqi }));

import { AQIPanel } from '@/components/eco/AQIPanel';
import { WeatherRadar } from '@/components/eco/WeatherRadar';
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
    expect(await screen.findByText('53°F')).toBeInTheDocument(); // 11.6 °C, shown in °F for US English
    expect(screen.getByText('Light rain')).toBeInTheDocument();
    expect(screen.getByText('New York')).toBeInTheDocument();
    expect(screen.getByText('Wind advisory')).toBeInTheDocument();
    expect(screen.getByText('80%')).toBeInTheDocument();
    expect(mock.post).toHaveBeenCalledWith('/api/lens/run', { domain: 'eco', action: 'weather-forecast', input: at });
  });
});
