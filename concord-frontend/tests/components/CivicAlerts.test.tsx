/// <reference types="@testing-library/jest-dom/vitest" />
/**
 * INC-SWEEP government F5, revised: when the location can't be read the panel
 * asks for a place instead of showing San Francisco's alerts.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));

import { CivicAlerts, PLACE_KEY } from '@/components/government/CivicAlerts';

const deny = () => vi.stubGlobal('navigator', {
  geolocation: { getCurrentPosition: (_ok: unknown, err: (e?: unknown) => void) => err({ code: 1, message: 'denied' }) },
});

describe('CivicAlerts', () => {
  beforeEach(() => {
    localStorage.clear();
    lensRunMock.mockReset();
    lensRunMock.mockResolvedValue({ data: { ok: true, result: { alerts: [], source: 'NWS' } } });
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('asks for a place when location is denied, and never reads San Francisco', async () => {
    deny();
    render(<CivicAlerts />);
    expect(await screen.findByText(/location isn.t available/i)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/San Francisco/);
    expect(lensRunMock).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Show alerts' })).toBeDisabled();
  });

  it('reads alerts for the typed place and remembers it', async () => {
    deny();
    render(<CivicAlerts />);
    fireEvent.change(await screen.findByLabelText('Latitude'), { target: { value: '41.7' } });
    fireEvent.change(screen.getByLabelText('Longitude'), { target: { value: '-73.92' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show alerts' }));
    await waitFor(() => expect(lensRunMock).toHaveBeenCalledWith(
      expect.objectContaining({ domain: 'government', action: 'alerts-current', input: { lat: 41.7, lng: -73.92 } }),
    ));
    expect(await screen.findByText('No active alerts for this place.')).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(PLACE_KEY) ?? 'null')).toEqual({ lat: 41.7, lng: -73.92 });
  });

  it('says the weather service did not answer instead of claiming no alerts', async () => {
    localStorage.setItem(PLACE_KEY, JSON.stringify({ lat: 41.7, lng: -73.92 }));
    lensRunMock.mockResolvedValue({ data: { ok: true, result: { alerts: [], source: 'fallback', error: 'HTTP 503' } } });
    render(<CivicAlerts />);
    expect(await screen.findByText(/didn.t answer/)).toBeInTheDocument();
    expect(screen.queryByText(/No active alerts/)).not.toBeInTheDocument();
  });

  it('uses the device location when it is allowed', async () => {
    vi.stubGlobal('navigator', {
      geolocation: { getCurrentPosition: (ok: (p: unknown) => void) => ok({ coords: { latitude: 40.1, longitude: -74.2 } }) },
    });
    render(<CivicAlerts />);
    expect(await screen.findByText('No active alerts for your location.')).toBeInTheDocument();
    expect(lensRunMock).toHaveBeenCalledWith(expect.objectContaining({ input: { lat: 40.1, lng: -74.2 } }));
  });
});
