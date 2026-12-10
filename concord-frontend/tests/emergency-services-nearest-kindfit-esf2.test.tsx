/**
 * ES-F2 frontend half (Pair 3 Draw 6, Review 5, 2026-12-03) — the CAD
 * console's incident detail now speaks about kind fitness: when the
 * kind a medical incident needs (ambulance) has no plotted available
 * unit, the panel says so and names the available-but-unpositioned
 * ambulance, instead of presenting the nearest fire_engine under a
 * bare RECOMMEND badge with no word about type. The server contract
 * is pinned in emergency-services-standdown-kindfit-esf1-esf2.test.js;
 * on the pre-cure console these notes do not exist.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, waitFor } from '@testing-library/react';
import React from 'react';

const lensRun = vi.fn();

vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRun(...args),
}));
vi.mock('@/components/viz', () => ({
  MapView: () => <div data-testid="map-view" />,
  TimelineView: () => <div data-testid="timeline-view" />,
}));

import { CADConsole } from '@/components/emergency-services/CADConsole';

const INCIDENT = {
  id: 'inc_1', summary: 'Cardiac arrest', kind: 'medical', priority: 1,
  location: '', status: 'open', assignedUnitId: null, lat: 40.0, lng: -73.0,
};
const NEAREST = {
  // Ranking half: no positioned ambulance, so the server recommends
  // nothing; the fire_engine stays listed unbadged.
  recommended: null,
  ranked: [
    { id: 'unit_1', name: 'Engine Plotted', kind: 'fire_engine', station: 'ST-1', distanceKm: 0.56, etaMinutes: 1, kindMatch: false },
  ],
  wantedKinds: ['ambulance'],
  wantedUnpositioned: [{ id: 'unit_2', name: 'Medic Unplotted', kind: 'ambulance' }],
};
const ROLLUP = {
  totalUnits: 2, available: 2, committed: 0, outOfService: 0,
  readinessPct: 100, status: 'fully-operational', byStatus: {}, byKind: {}, kindCoverageGaps: [],
};

function ok(result: unknown) {
  return Promise.resolve({ data: { ok: true, result } });
}

beforeEach(() => {
  lensRun.mockReset();
  lensRun.mockImplementation((_domain: string, action: string) => {
    switch (action) {
      case 'incident-list': return ok({ incidents: [INCIDENT] });
      case 'unit-list': return ok({ units: [], count: 0, available: 0 });
      case 'map-state': return ok({ incidentPins: [], unitPins: [] });
      case 'triage-queue': return ok({ queue: [{ ...INCIDENT, ageMinutes: 3 }] });
      case 'active-alerts': return ok({ alerts: [] });
      case 'readiness-rollup': return ok(ROLLUP);
      case 'incident-timeline': return ok({ events: [] });
      case 'nearest-unit': return ok(NEAREST);
      default: return ok({});
    }
  });
});

describe('CADConsole — nearest-unit kind fitness (ES-F2)', () => {
  it('names the unmet kind and the unpositioned wanted unit in the detail', async () => {
    const { getByText, findByText } = render(<CADConsole />);
    await waitFor(() => expect(getByText('Cardiac arrest')).toBeInTheDocument());
    fireEvent.click(getByText('Cardiac arrest'));
    expect(await findByText(/No available ambulance with a map position/)).toBeInTheDocument();
    expect(await findByText(/Medic Unplotted \(ambulance\) is available but has no map position/)).toBeInTheDocument();
  });

  it('does not badge the wrong-kind unit RECOMMEND when nothing is recommended', async () => {
    const { getByText, findByText, queryByText } = render(<CADConsole />);
    await waitFor(() => expect(getByText('Cardiac arrest')).toBeInTheDocument());
    fireEvent.click(getByText('Cardiac arrest'));
    expect(await findByText(/Engine Plotted/)).toBeInTheDocument();
    expect(queryByText('RECOMMEND')).not.toBeInTheDocument();
  });
});
