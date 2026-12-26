/// <reference types="@testing-library/jest-dom/vitest" />
/** The real-world forecast opens on the person's own place, never a default city. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRunMock(...a) }));
vi.mock('@/components/dtu/SaveAsDtuButton', () => ({ SaveAsDtuButton: () => null }));

import { WeatherForecast, FORECAST_PLACE_KEY } from '@/components/forecast/WeatherForecast';

const geo = Object.getOwnPropertyDescriptor(window.navigator, 'geolocation');
const setGeo = (value: unknown) => Object.defineProperty(window.navigator, 'geolocation', { value, configurable: true });
const show = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><WeatherForecast /></QueryClientProvider>);
const WEEK = { data: { ok: true, result: { data: { current: { temperature_2m: 3, relative_humidity_2m: 60, weather_code: 1 }, daily: { time: ['2026-12-26'], temperature_2m_max: [5], temperature_2m_min: [-2], precipitation_sum: [0], weather_code: [1], wind_speed_10m_max: [10] } } } } };

describe('WeatherForecast place', () => {
  beforeEach(() => { localStorage.clear(); lensRunMock.mockReset(); lensRunMock.mockResolvedValue(WEEK); });
  afterEach(() => { cleanup(); if (geo) Object.defineProperty(window.navigator, 'geolocation', geo); });

  it('uses the device location when allowed, and is labelled as real-world weather', async () => {
    setGeo({ getCurrentPosition: (ok: (p: unknown) => void) => ok({ coords: { latitude: 41.7, longitude: -73.92 } }) });
    show();
    await waitFor(() => expect(lensRunMock).toHaveBeenCalledWith('forecast', 'realWeather', { lat: 41.7, lon: -73.92, preset: 'week' }));
    expect(screen.getByText('Real-world 7-day forecast')).toBeInTheDocument();
    expect(screen.getByLabelText('Forecast place')).toHaveValue('here');
  });

  it('asks for a city when location is denied, and never fetches San Francisco', async () => {
    setGeo({ getCurrentPosition: (_ok: unknown, err: () => void) => err() });
    show();
    expect(await screen.findByTestId('forecast-pick-city')).toBeInTheDocument();
    expect(lensRunMock).not.toHaveBeenCalled();
  });

  it('remembers a picked city', async () => {
    setGeo({ getCurrentPosition: (_ok: unknown, err: () => void) => err() });
    const first = show();
    fireEvent.change(screen.getByLabelText('Forecast place'), { target: { value: 'london' } });
    await waitFor(() => expect(lensRunMock).toHaveBeenCalledWith('forecast', 'realWeather', { lat: 51.51, lon: -0.13, preset: 'week' }));
    expect(localStorage.getItem(FORECAST_PLACE_KEY)).toBe('london');
    first.unmount();
    show();
    await waitFor(() => expect(screen.getByLabelText('Forecast place')).toHaveValue('london'));
  });
});
