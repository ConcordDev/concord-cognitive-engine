/**
 * Public Safety — The Dispatch Board contract.
 * Rooms once; 911 boundary standing; band counts reconcile; an
 * unpositioned incident is listed, never pinned or ranked; nearest
 * unit is a labelled recommendation until dispatch is confirmed;
 * readiness shows its roster rule; empty board invents nothing.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import React from 'react';

const mocks = vi.hoisted(() => ({ lensRun: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ lensRun: mocks.lensRun }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) =>
    React.createElement('a', { href, ...rest }, children),
}));

import DispatchBoard from '@/components/emergency-services/DispatchBoard';

const now = new Date().toISOString();
function boardFixture(over: Record<string, unknown> = {}) {
  const incidents = [
    {
      id: 'inc1', summary: 'TEST medical call', kind: 'medical', priority: 1,
      priorityLabel: 'P1 — Critical', band: 'High', status: 'open', statusWords: 'Open — awaiting unit',
      location: 'TEST Main St', lat: 41.7, lng: -73.9, hasPosition: true,
      assignedUnitId: null, ageMinutes: 0, createdAt: now,
    },
    {
      id: 'inc2', summary: 'TEST alarm report', kind: 'fire', priority: 3,
      priorityLabel: 'P3 — Urgent', band: 'Medium', status: 'open', statusWords: 'Open — awaiting unit',
      location: '', lat: null, lng: null, hasPosition: false,
      assignedUnitId: null, ageMinutes: 0, createdAt: now,
    },
    {
      id: 'inc3', summary: 'TEST welfare check', kind: 'other', priority: 5,
      priorityLabel: 'P5 — Non-urgent', band: 'Low', status: 'open', statusWords: 'Open — awaiting unit',
      location: '', lat: null, lng: null, hasPosition: false,
      assignedUnitId: null, ageMinutes: 0, createdAt: now,
    },
  ];
  const units = [
    {
      id: 'u1', name: 'TEST Amb 1', kind: 'ambulance', status: 'available', statusWords: 'Available',
      station: 'TEST Station 1', lat: 41.71, lng: -73.91, hasPosition: true,
      assignedIncidentId: null, allowedNext: ['out_of_service'],
    },
    {
      id: 'u2', name: 'TEST Engine 1', kind: 'fire_engine', status: 'dispatched', statusWords: 'Dispatched (record confirmed)',
      station: 'TEST Station 1', lat: 41.72, lng: -73.92, hasPosition: true,
      assignedIncidentId: 'inc-other', allowedNext: ['en_route', 'available', 'out_of_service'],
    },
    {
      id: 'u3', name: 'TEST Patrol 1', kind: 'patrol', status: 'available', statusWords: 'Available',
      station: '', lat: null, lng: null, hasPosition: false,
      assignedIncidentId: null, allowedNext: ['out_of_service'],
    },
  ];
  return {
    scope: 'user', orgId: null, tier: null,
    basis: 'Counts are this board\u2019s incident/unit records in the selected scope. Positions are operator-entered records with no live GPS.',
    safety: 'Planning and coordination board — not an official emergency service. In an emergency call 911.',
    counts: {
      incidents: 3, openIncidents: 3, resolvedIncidents: 0, cancelledIncidents: 0,
      bands: { High: 1, Medium: 1, Low: 1 }, unassignedOpen: 3, boardRuleBreaches: 0,
      units: 3, unitByStatus: { available: 2, dispatched: 1 },
      unitByKind: { ambulance: 1, fire_engine: 1, patrol: 1 }, availableUnits: 2,
      positionedIncidents: 1, unpositionedOpenIncidents: 2,
      positionedUnits: 2, unpositionedUnits: 1, events: 1,
    },
    incidents, units,
    queue: incidents.map((i, idx) => ({
      id: i.id, summary: i.summary, kind: i.kind, priority: i.priority,
      priorityLabel: i.priorityLabel, band: i.band, status: i.status,
      statusWords: i.statusWords, assignedUnitId: null, ageMinutes: 0,
      dispatchScore: [125, 85, 45][idx], waitingUnassigned: true, boardRuleBreach: false,
    })),
    queueRule: 'Triage order is the board\u2019s dispatch score: (6 − priority) × 20 + waiting minutes capped at 40 + 25 if unassigned.',
    readiness: {
      readinessPct: 67,
      statusWords: 'Ready — at least 60% of the roster available',
      rule: 'Readiness % = available units ÷ roster total. Ready ≥60%, Stretched 30–59%.',
      kindCoverageGaps: ['fire_engine'],
      gapRule: 'A kind gap means a live incident wants that unit kind and no unit of that kind is available.',
    },
    alerts: [{ incidentId: 'inc1', level: 'critical', summary: 'TEST medical call', ageMinutes: 0, boardRuleBreach: false }],
    recentEvents: [{ id: 'e1', incidentId: 'inc1', kind: 'created', detail: 'Incident recorded', at: now }],
    ...over,
  };
}

function emptyBoard() {
  return boardFixture({
    counts: {
      incidents: 0, openIncidents: 0, resolvedIncidents: 0, cancelledIncidents: 0,
      bands: { High: 0, Medium: 0, Low: 0 }, unassignedOpen: 0, boardRuleBreaches: 0,
      units: 0, unitByStatus: {}, unitByKind: {}, availableUnits: 0,
      positionedIncidents: 0, unpositionedOpenIncidents: 0,
      positionedUnits: 0, unpositionedUnits: 0, events: 0,
    },
    incidents: [], units: [], queue: [], alerts: [], recentEvents: [],
    readiness: {
      readinessPct: null, statusWords: 'No roster — readiness cannot be derived',
      rule: 'Readiness % = available units ÷ roster total.',
      kindCoverageGaps: [], gapRule: 'A kind gap means a live incident wants that unit kind and no unit of that kind is available.',
    },
  });
}

beforeEach(() => {
  mocks.lensRun.mockReset();
  mocks.lensRun.mockImplementation(async (spec: { action: string }) => {
    if (spec.action === 'dispatch-board') return { data: { ok: true, result: boardFixture(), error: null } };
    if (spec.action === 'agency-mine') return { data: { ok: true, result: { organizations: [] }, error: null } };
    if (spec.action === 'nearest-unit') {
      return {
        data: {
          ok: true, error: null,
          result: {
            incidentId: 'inc1', noPosition: false,
            recommended: { id: 'u1', name: 'TEST Amb 1', kind: 'ambulance', distanceKm: 1.4, etaMinutes: 2, kindMatch: true },
            ranked: [{ id: 'u1', name: 'TEST Amb 1', kind: 'ambulance', distanceKm: 1.4, etaMinutes: 2, kindMatch: true }],
            wantedUnpositioned: [],
          },
        },
      };
    }
    return { data: { ok: true, result: {}, error: null } };
  });
});

describe('Dispatch Board', () => {
  it('renders rooms once, 911 boundary, caption, reconciled bands, and a recommendation that has not dispatched', async () => {
    render(<DispatchBoard room="board" onRoomChange={() => {}} />);
    await waitFor(() => expect(screen.getByText(/A unit moves only when its status is confirmed/)).toBeTruthy());
    for (const label of ['Board', 'Incidents', 'Units', 'Triage', 'Timeline', 'Readiness', 'Quakes']) {
      expect(screen.getAllByRole('button', { name: label })).toHaveLength(1);
    }
    expect(screen.getByText(/Planning and coordination board — not an official emergency service\. In an emergency call 911/)).toBeTruthy();
    expect(screen.getByText(/3 open = 1 High \+ 1 Medium \+ 1 Low/)).toBeTruthy();
    expect(screen.getByText(/1 of 3 open incidents and 2 of 3 units have recorded positions/)).toBeTruthy();
    expect(screen.getByText(/2 open incident\(s\) and 1 unit\(s\) are unpositioned and listed, not pinned/)).toBeTruthy();
    await waitFor(() => expect(screen.getByText(/Recommended:/)).toBeTruthy());
    expect(screen.getByText(/Recommendation only until you confirm dispatch/)).toBeTruthy();
    expect(screen.getByText(/estimate 1\.4 km \(0\.9 mi\) straight-line/)).toBeTruthy();
    const primary = screen.getByRole('button', { name: /Dispatch nearest unit/ });
    expect((primary as HTMLElement).style.backgroundColor).toBe('rgb(29, 95, 214)');
    expect(screen.getByText(/Ready — at least 60% of the roster available/)).toBeTruthy();
    expect(screen.getByText(/Available ÷ roster · Ready ≥60% · Stretched 30–59%/)).toBeTruthy();
    expect(screen.queryByText(/All systems normal/)).toBeNull();
  });

  it('empty board is honest: no queue, no roster, no invented readiness or dispatch', async () => {
    mocks.lensRun.mockImplementation(async (spec: { action: string }) => {
      if (spec.action === 'dispatch-board') return { data: { ok: true, result: emptyBoard(), error: null } };
      if (spec.action === 'agency-mine') return { data: { ok: true, result: { organizations: [] }, error: null } };
      return { data: { ok: true, result: {}, error: null } };
    });
    render(<DispatchBoard room="board" onRoomChange={() => {}} />);
    await waitFor(() => expect(screen.getByText(/Queue is empty — no open incidents/)).toBeTruthy());
    expect(screen.getByText(/No positioned records on this board/)).toBeTruthy();
    expect(screen.getByText(/No units on the roster/)).toBeTruthy();
    expect(screen.getByText(/No roster — readiness cannot be derived/)).toBeTruthy();
    expect((screen.getByRole('button', { name: /Dispatch nearest unit/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('triage room prints the score formula and the training calculator refuses silent defaults', async () => {
    render(<DispatchBoard room="triage" onRoomChange={() => {}} />);
    await waitFor(() => expect(screen.getByText(/dispatch score 125 = \(6−1\)×20/)).toBeTruthy());
    expect(screen.getByText(/Training\/planning aid only — it does not direct care/)).toBeTruthy();
    expect((screen.getByRole('button', { name: /Run training calculation/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/server refuses missing or invalid vitals instead of inventing defaults/)).toBeTruthy();
  });

  it('invalid stored records are named on the board, not silently counted', async () => {
    mocks.lensRun.mockImplementation(async (spec: { action: string }) => {
      if (spec.action === 'dispatch-board') return { data: { ok: true, result: boardFixture({ invalidRecords: { incidents: 1, units: 0, events: 0 }, invalidNote: '1 incident, 0 unit and 0 event record(s) in this scope failed validation and are excluded from every count above — they are not silently counted, pinned or ranked.' }), error: null } };
      if (spec.action === 'agency-mine') return { data: { ok: true, result: { organizations: [] }, error: null } };
      return { data: { ok: true, result: {}, error: null } };
    });
    render(<DispatchBoard room="board" onRoomChange={() => {}} />);
    await waitFor(() => expect(screen.getByText(/failed validation and are excluded from every count/)).toBeTruthy());
  });

  it('quakes room loads nothing until fetched and never calls a quiet feed an all-clear', async () => {
    render(<DispatchBoard room="quakes" onRoomChange={() => {}} />);
    await waitFor(() => expect(screen.getByText(/No quake data loaded yet/)).toBeTruthy());
    expect(screen.getByText(/USGS Earthquake Hazards Program, magnitude 2\.5\+ past day/)).toBeTruthy();
    expect(screen.getByText(/a quiet feed is not an all-clear/)).toBeTruthy();
    expect(screen.getByText(/Not an official emergency service, CAD system, or 911 console/)).toBeTruthy();
  });
});
