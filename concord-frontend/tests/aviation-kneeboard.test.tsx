/**
 * Aviation — The Kneeboard Chart contract.
 * Route line only for a saved plan with sourced coordinates; drafts
 * draw nothing; safety copy visible; filing is a rehearsal, never
 * ATC-filed; currency reads "no record" honestly; sole magenta
 * primary is Save flight plan.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

const mocks = vi.hoisted(() => ({ lensRun: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ lensRun: mocks.lensRun }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) =>
    React.createElement('a', { href, ...rest }, children),
}));

import KneeboardChart from '@/components/aviation/KneeboardChart';

function boardFixture(over: Record<string, unknown> = {}) {
  return {
    basis: 'Counts are this account\u2019s aviation domain records only.',
    safety: 'Planning aid — check official sources before flight. Not filed with ATC unless filing is confirmed.',
    counts: {
      plans: 2, draftPlans: 1, savedPlans: 1, savedPlansWithoutCoords: 0, routeLines: 1,
      aircraft: 1, logbookEntries: 1, totalHours: 1.5, tracks: 0, activeTracks: 0,
      watched: 1, filingRehearsals: 1, endorsements: 0, ratings: 0, currencyEvents: 0,
    },
    plans: [
      {
        id: 'plan_saved', from: 'KPOU', to: 'KALB', waypoints: [], alternates: ['KSWF'],
        status: 'saved', aircraftId: 'ac1', departureAt: '2026-12-26T15:00:00.000Z', notes: 'TEST plan',
        fromCoords: { lat: 41.626, lng: -73.884 }, toCoords: { lat: 42.748, lng: -73.802 },
        coordSource: 'OurAirports (CC0) fallback', distance_nm: 68, ete_minutes: 37,
        distanceBasis: 'direct great-circle between sourced endpoint coordinates',
        eteBasis: 'still-air at stated TAS; no wind correction',
        altitude: 5500, tas: 110, fuelGallons: 5, missingInputs: [], fuelIssues: ['insufficient fuel: 5 gal stated, estimated burn 5.3 gal plus 6.4 gal reserve — add fuel or plan fuel stops'], createdAt: '2026-12-24T12:00:00Z',
      },
      {
        id: 'plan_draft', from: 'KPOU', to: 'KSWF', waypoints: [], alternates: [],
        status: 'draft', aircraftId: null, departureAt: null, notes: '',
        fromCoords: { lat: 41.626, lng: -73.884 }, toCoords: { lat: 41.504, lng: -74.105 },
        coordSource: 'OurAirports (CC0) fallback', distance_nm: 12, ete_minutes: null,
        altitude: null, tas: null, fuelGallons: null,
        missingInputs: ['altitude', 'tas', 'fuelBurnGph', 'reserveMinutes', 'fuelGallons'],
        createdAt: '2026-12-24T11:00:00Z',
      },
    ],
    routeLines: [{
      planId: 'plan_saved', from: 'KPOU', to: 'KALB', waypoints: [],
      fromCoords: { lat: 41.626, lng: -73.884 }, toCoords: { lat: 42.748, lng: -73.802 },
      waypointCoords: [], routeCoords: [{ lat: 41.626, lng: -73.884 }, { lat: 42.748, lng: -73.802 }],
      coordSource: 'OurAirports (CC0) fallback', distance_nm: 68, ete_minutes: 37,
    }],
    aircraft: [{ id: 'ac1', tail: 'NTEST1', make: 'Cessna', model: '172S', cruiseKts: 110, fuelBurnGph: 8.5, fuelCapacityGal: 53, maxTakeoffWeightLbs: 2550, emptyWeightLbs: 1663, hobbsHours: 101.5, tachHours: 90 }],
    logbook: [{ id: 'log1', aircraftId: 'ac1', tail: 'NTEST1', aircraftRecordPresent: true, date: '2026-12-20', from: 'KPOU', to: 'KALB', totalHours: 1.5, pic: 1.5, crossCountry: 1.5, night: 0.5, instrument: 0, dayLandings: 2, nightLandings: 1, conditions: 'VFR', remarks: 'TEST flight' }],
    totals: {
      totalHours: 1.5, pic: 1.5, sic: 0, crossCountry: 1.5, night: 0.5, instrument: 0, simulated: 0,
      totalFlights: 1, dayLandings: 2, nightLandings: 1,
      overlapNote: 'PIC, SIC, cross-country, night, instrument and simulated overlap total time — never summed into total hours.',
    },
    currency: {
      basis: 'Simplified day-count model. This is not a legal currency determination.',
      flightReview: { lastDate: null, daysSince: null, state: 'no record' },
      ipc: { lastDate: null, daysSince: null, state: 'no record' },
      medical: { lastDate: null, kind: null, daysSince: null, validityDays: null, state: 'no record' },
      passenger90: { dayLandings: 2, nightLandings: 1, dayState: '2 of 3 day landings recorded in 90 days', nightState: '1 of 3 night landings recorded in 90 days' },
      ifr180: { approaches: 0, state: '0 of 6 approaches recorded in 180 days' },
    },
    currencyEvents: [],
    tracks: [],
    watched: [{ id: 'w1', ident: 'TEST123', addedAt: '2026-12-24T12:00:00Z', lastSeenAt: null, lastPosition: null, positionKnown: false, positionWords: 'no position source has reported this flight — watchlist entry only, not live tracking' }],
    filings: [{
      id: 'f1', planId: 'plan_saved', localReference: 'CCTEST1', rawStatus: 'filed',
      statusWords: 'Filing rehearsal record — NOT filed with ATC. Nothing was transmitted; the reference is local to Concord.',
      flightRules: 'VFR', departureTime: '2026-12-26T15:00:00Z', recordedAt: '2026-12-24T12:30:00Z', issues: [],
    }],
    endorsements: [],
    ratings: [],
    ...over,
  };
}

beforeEach(() => {
  mocks.lensRun.mockReset();
  mocks.lensRun.mockImplementation(async (spec: { action: string }) => {
    if (spec.action === 'kneeboard-board') return { data: { ok: true, result: boardFixture(), error: null } };
    return { data: { ok: true, result: {}, error: null } };
  });
});

describe('Kneeboard Chart', () => {
  it('renders rooms once, safety copy, caption, and only the saved route line', async () => {
    render(<KneeboardChart room="chart" onRoomChange={() => {}} />);
    await waitFor(() => expect(screen.getByText(/A route line appears only when a flight plan is saved/)).toBeTruthy());
    for (const label of ['Chart', 'Briefing', 'Aircraft', 'Logbook', 'Currency', 'Traffic']) {
      expect(screen.getAllByRole('button', { name: label })).toHaveLength(1);
    }
    expect(screen.getByText(/Planning aid — check official sources before flight\. Not filed with ATC/)).toBeTruthy();
    expect(screen.getByText(/SCHEMATIC — not a sectional chart/)).toBeTruthy();
    expect(screen.getByText(/No airspace \/ TFR \/ terrain layer loaded/)).toBeTruthy();
    expect(screen.getAllByText(/68 NM direct/).length).toBeGreaterThanOrEqual(1);
    // Draft is listed as a draft with missing inputs, and draws no line:
    expect(screen.getByText(/Draft — no route line/)).toBeTruthy();
    expect(screen.getByText(/Missing: altitude, tas/)).toBeTruthy();
    expect(screen.getAllByText(/insufficient fuel: 5 gal stated/).length).toBeGreaterThanOrEqual(1);
    // Chart SVG carries exactly one saved route line (the draft's
    // record distance may list, but it draws nothing):
    expect(screen.getByLabelText(/Schematic chart with 1 saved route line/)).toBeTruthy();
    // Sole magenta primary:
    const save = screen.getByRole('button', { name: /Save flight plan/ });
    expect((save as HTMLElement).style.backgroundColor).toBeTruthy();
    // Currency no-record honesty on chart rail:
    expect(screen.getAllByText(/no record/).length).toBeGreaterThanOrEqual(2);
  });

  it('waypoint route reads as summed route legs, filing ghost named', async () => {
    const base = boardFixture();
    mocks.lensRun.mockImplementation(async (spec: { action: string }) => {
      if (spec.action === 'kneeboard-board') return { data: { ok: true, result: boardFixture({
        plans: [{ ...(base.plans as Record<string, unknown>[])[0], waypoints: ['KSWF'], distance_nm: 90, distanceBasis: 'great-circle legs summed over sourced route coordinates (departure, waypoints, destination)' }],
        routeLines: [{ planId: 'plan_saved', from: 'KPOU', to: 'KALB', waypoints: ['KSWF'],
          fromCoords: { lat: 41.626, lng: -73.884 }, toCoords: { lat: 42.748, lng: -73.802 },
          waypointCoords: [{ lat: 41.504, lng: -74.105 }],
          routeCoords: [{ lat: 41.626, lng: -73.884 }, { lat: 41.504, lng: -74.105 }, { lat: 42.748, lng: -73.802 }],
          coordSource: 'OurAirports (CC0) fallback', distance_nm: 90, ete_minutes: 49 }],
        filings: [{ id: 'f1', planId: 'plan_gone', planRecordPresent: false, localReference: 'CCTEST1', rawStatus: 'filed',
          statusWords: 'Filing rehearsal record — NOT filed with ATC. Nothing was transmitted; the reference is local to Concord.',
          flightRules: 'VFR', departureTime: '2026-12-26T15:00:00Z', recordedAt: '2026-12-24T12:30:00Z', issues: [] }],
      }), error: null } };
      return { data: { ok: true, result: {}, error: null } };
    });
    const { unmount } = render(<KneeboardChart room="chart" onRoomChange={() => {}} />);
    await waitFor(() => expect(screen.getAllByText(/90 NM route/).length).toBeGreaterThanOrEqual(1));
    expect(screen.getByText(/legs summed, sourced coords/)).toBeTruthy();
    unmount();
    render(<KneeboardChart room="traffic" onRoomChange={() => {}} />);
    await waitFor(() => expect(screen.getByText(/Plan record deleted/)).toBeTruthy());
  });

  it('traffic room: watchlist claims no live position and filing is a rehearsal', async () => {
    render(<KneeboardChart room="traffic" onRoomChange={() => {}} />);
    await waitFor(() => expect(screen.getByText(/TEST123/)).toBeTruthy());
    expect(screen.getAllByText(/not live tracking/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/never seen by a source/)).toBeTruthy();
    expect(screen.getByText(/Filing rehearsal record — NOT filed with ATC/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Record filing rehearsal \(not ATC\)/ })).toBeTruthy();
    expect(screen.getByText(/never stored or returned/)).toBeTruthy();
  });

  it('currency room states the simplified-model boundary', async () => {
    render(<KneeboardChart room="currency" onRoomChange={() => {}} />);
    await waitFor(() => expect(screen.getByText(/not a legal currency determination/)).toBeTruthy());
    expect(screen.getByText(/2 of 3 day landings recorded in 90 days/)).toBeTruthy();
    expect(screen.getByText(/certificate numbers are never asked for/)).toBeTruthy();
  });

  it('empty board is honest: no route, no invented fleet or totals', async () => {
    mocks.lensRun.mockImplementation(async () => ({
      data: {
        ok: true, error: null,
        result: boardFixture({
          counts: { plans: 0, draftPlans: 0, savedPlans: 0, savedPlansWithoutCoords: 0, routeLines: 0, aircraft: 0, logbookEntries: 0, totalHours: 0, tracks: 0, activeTracks: 0, watched: 0, filingRehearsals: 0, endorsements: 0, ratings: 0, currencyEvents: 0 },
          plans: [], routeLines: [], aircraft: [], logbook: [], watched: [], filings: [],
          totals: { totalHours: 0, pic: 0, sic: 0, crossCountry: 0, night: 0, instrument: 0, simulated: 0, totalFlights: 0, dayLandings: 0, nightLandings: 0, overlapNote: 'Categories overlap total time.' },
        }),
      },
    }));
    render(<KneeboardChart room="chart" onRoomChange={() => {}} />);
    await waitFor(() => expect(screen.getByText(/No saved route on this chart/)).toBeTruthy());
    expect(screen.getByText(/No flight plans yet/)).toBeTruthy();
    expect(screen.getByText(/No aircraft records/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Logbook' }));
  });

  it('load failure is not an empty kneeboard and offers retry', async () => {
    mocks.lensRun.mockImplementation(async () => ({ data: { ok: false, result: null, error: 'board unavailable' } }));
    render(<KneeboardChart room="chart" onRoomChange={() => {}} />);
    await waitFor(() => expect(screen.getByText(/Counts are unknown — this is not an empty kneeboard/)).toBeTruthy());
    expect(screen.getByRole('button', { name: /Retry loading/ })).toBeTruthy();
    expect(screen.queryByText(/No flight plans yet/)).toBeNull();
  });

  it('briefing labels derived category as derived and names stations past the cap', async () => {
    mocks.lensRun.mockImplementation(async (spec: { action: string }) => {
      if (spec.action === 'kneeboard-board') return { data: { ok: true, result: boardFixture(), error: null } };
      if (spec.action === 'weather-metar') return { data: { ok: true, error: null, result: {
        source: 'aviationweather.gov', requested: ['KPOU', 'KSEA'], missingStations: ['KSEA'], truncatedStations: ['KSEA'],
        note: 'Station cap is 10 per request — not fetched: KSEA.',
        reports: [{ icaoId: 'KPOU', rawText: 'KPOU AUTO 10SM FEW050', reportTime: '2026-12-24T12:00:00Z', windDir: 180, windSpd: 10, visibilityMi: 10, tempC: 20, dewpC: 10, altim: 1013, flightCategory: 'VFR', flightCategorySource: 'derived', clouds: [] }],
      } } };
      if (spec.action === 'weather-taf') return { data: { ok: true, error: null, result: { source: 'aviationweather.gov', forecasts: [], missingStations: ['KSEA'], truncatedStations: ['KSEA'] } } };
      return { data: { ok: true, result: {}, error: null } };
    });
    render(<KneeboardChart room="briefing" onRoomChange={() => {}} />);
    await waitFor(() => expect(screen.getByRole('button', { name: /Fetch briefing/ })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /Fetch briefing/ }));
    await waitFor(() => expect(screen.getByText(/category derived by Concord/)).toBeTruthy());
    expect(screen.queryByText(/category as reported by source: VFR/)).toBeNull();
    expect(screen.getAllByText(/KSEA/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/not fetched|cap is 10/i).length).toBeGreaterThanOrEqual(1);
  });
});
