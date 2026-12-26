/// <reference types="@testing-library/jest-dom/vitest" />
/** Eco asks for a place instead of reading San Francisco when location is off. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
  apiHelpers: { lens: { runDomain: vi.fn() } },
  api: { post: vi.fn(async () => ({ data: { result: null } })) },
}));
vi.mock('@/components/auth/GuestWelcome', () => ({ useGuestBlocked: () => false }));
vi.mock('@/components/dtu/SaveAsDtuButton', () => ({ SaveAsDtuButton: () => null }));

import { AQIPanel } from '@/components/eco/AQIPanel';
import { WeatherPanel } from '@/components/eco/WeatherPanel';

const geo = Object.getOwnPropertyDescriptor(window.navigator, 'geolocation');
const AQI = { aqi: 30, pm25: 5, pm10: 8, o3: 20, no2: 3, co: 0.2, so2: 1, category: 'good', recommendation: 'Fine.', source: 'test', lat: 41.7, lng: -73.92 };

describe('Eco without a device location', () => {
  beforeEach(() => {
    localStorage.clear();
    lensRunMock.mockReset();
    lensRunMock.mockResolvedValue({ data: { ok: true, result: AQI } });
    Object.defineProperty(window.navigator, 'geolocation', {
      value: { getCurrentPosition: (_ok: unknown, err: () => void) => err() }, configurable: true,
    });
  });
  afterEach(() => {
    cleanup();
    if (geo) Object.defineProperty(window.navigator, 'geolocation', geo);
  });

  it('air quality asks for a place, then reads it', async () => {
    render(<AQIPanel />);
    expect(await screen.findByText(/location isn.t available/i)).toBeInTheDocument();
    expect(lensRunMock).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Latitude'), { target: { value: '41.7' } });
    fireEvent.change(screen.getByLabelText('Longitude'), { target: { value: '-73.92' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use this place' }));
    await waitFor(() => expect(lensRunMock).toHaveBeenCalledWith('eco', 'aqi-current', { lat: 41.7, lng: -73.92 }));
    expect(document.body.textContent).not.toMatch(/San Francisco|37\.77/);
  });

  it('the weather card starts empty and waits for a place', () => {
    const client = new QueryClient();
    render(<QueryClientProvider client={client}><WeatherPanel /></QueryClientProvider>);
    expect(screen.getByLabelText('Latitude')).toHaveValue(null);
    expect(screen.getByRole('button', { name: /Load/ })).toBeDisabled();
  });
});
