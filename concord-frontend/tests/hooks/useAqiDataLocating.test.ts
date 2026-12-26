/**
 * GB-1538 / FIX-graph-010 (Air leg) — the eco surfaces' locating phase
 * had no resolution guarantee: with geolocation unavailable, or a
 * browser that never answers getCurrentPosition, coords stayed null
 * forever — EcoOverviewHero sat on 'Locating…' perpetually, WeatherRadar
 * on 'Locating you…', and AQIPanel fell through to 'AQI failed: no
 * data'. The hook (and WeatherRadar's local copy) now always resolve on
 * a hard deadline: to a saved Eco place, or to needsPlace so the card asks
 * for one. There is no stand-in city (it used to be San Francisco).
 * The Meta/Health leg of the ticket is already cured at head —
 * components/meta/SystemHealth.tsx reads the nested health envelope
 * (its header comment records the flat-key defect) and does not render
 * data-less tiles.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));

import { useAqiData } from '@/hooks/useAqiData';
import { saveEcoPlace } from '@/components/eco/eco-place';

const AQI = {
  aqi: 42, pm25: 10, pm10: 12, o3: 30, no2: 5, co: 0.3, so2: 2,
  category: 'good', recommendation: 'Fine.', source: 'test', lat: 37.77, lng: -122.42,
};

const geoDescriptor = Object.getOwnPropertyDescriptor(window.navigator, 'geolocation');

function setGeolocation(value: unknown) {
  Object.defineProperty(window.navigator, 'geolocation', { value, configurable: true });
}

describe('useAqiData locating resolution (FIX-graph-010)', () => {
  beforeEach(() => {
    localStorage.clear();
    lensRunMock.mockReset();
    lensRunMock.mockResolvedValue({ data: { ok: true, result: AQI } });
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    if (geoDescriptor) Object.defineProperty(window.navigator, 'geolocation', geoDescriptor);
  });

  it('a geolocation request that is never answered asks for a place after the watchdog', async () => {
    setGeolocation({ getCurrentPosition: () => { /* never calls back */ } });
    const { result } = renderHook(() => useAqiData());
    expect(result.current.locating).toBe(true);
    await act(async () => { vi.advanceTimersByTime(6000); });
    await act(async () => { await Promise.resolve(); });
    expect(result.current.locating).toBe(false);
    expect(result.current.needsPlace).toBe(true);
    expect(lensRunMock).not.toHaveBeenCalled();
  });

  it('geolocation unavailable uses the saved Eco place, never San Francisco', async () => {
    localStorage.setItem('eco-place', JSON.stringify({ lat: 41.7, lng: -73.92 }));
    setGeolocation(undefined);
    const { result } = renderHook(() => useAqiData());
    await act(async () => { await Promise.resolve(); });
    expect(result.current.needsPlace).toBe(false);
    expect(lensRunMock).toHaveBeenCalledWith('eco', 'aqi-current', { lat: 41.7, lng: -73.92 });
    expect(lensRunMock).not.toHaveBeenCalledWith('eco', 'aqi-current', { lat: 37.7749, lng: -122.4194 });
  });

  it('a place saved while waiting is picked up', async () => {
    setGeolocation(undefined);
    const { result } = renderHook(() => useAqiData());
    await act(async () => { await Promise.resolve(); });
    expect(result.current.needsPlace).toBe(true);
    await act(async () => { saveEcoPlace({ lat: 40.1, lng: -74.2 }); });
    await act(async () => { await Promise.resolve(); });
    expect(result.current.needsPlace).toBe(false);
    expect(lensRunMock).toHaveBeenCalledWith('eco', 'aqi-current', { lat: 40.1, lng: -74.2 });
  });

  it('a real position is used as-is (no fallback regression)', async () => {
    setGeolocation({
      getCurrentPosition: (ok: PositionCallback) => ok({ coords: { latitude: 42.03, longitude: -93.63 } } as GeolocationPosition),
    });
    const { result } = renderHook(() => useAqiData());
    await act(async () => { await Promise.resolve(); });
    expect(lensRunMock).toHaveBeenCalledWith('eco', 'aqi-current', { lat: 42.03, lng: -93.63 });
    expect(result.current.data?.aqi).toBe(42);
  });
});
