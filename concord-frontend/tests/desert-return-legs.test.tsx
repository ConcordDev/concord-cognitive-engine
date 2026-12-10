/**
 * Desert return legs (R4 re-walk):
 *  - F-cycle-3: resource nodes had no Edit control anywhere.
 *  - F-cycle-4: a sighting dated 2026-12-04 displayed "Dec 3, 2026"
 *    (date-only values parsed as UTC midnight west of UTC).
 *  - F-cycle-6: route, node, and sighting deletes fired unconfirmed
 *    on first click; they now use the platform two-step confirm.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));
vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('@/components/lens/KeepRecordActions', () => ({
  KeepRecordActions: () => null,
}));
vi.mock('@/components/desert/desertKeep', () => ({
  desertKeptRecord: () => null,
}));

import { ResourceNodeMap } from '@/components/desert/ResourceNodeMap';
import { WildlifeSightingLog, fmtDate } from '@/components/desert/WildlifeSightingLog';
import { ExpeditionPlanner } from '@/components/desert/ExpeditionPlanner';

const NODE = {
  id: 'node_1', kind: 'water', name: 'Oasis well', lat: 25, lng: 30,
  notes: 'reliable', reliability: 'confirmed', severity: null,
};
const SIGHTING = {
  id: 'sighting_1', species: 'Desert bighorn sheep', commonOrScientific: '',
  count: 2, lat: 25, lng: 30, observedAt: '2026-12-04', behavior: '',
  confidence: 'probable', notes: '', photoUrl: null,
  createdAt: '2026-12-04T00:00:00.000Z', updatedAt: '2026-12-04T00:00:00.000Z',
};
const ROUTE = {
  id: 'route_1', name: 'Sahara Crossing',
  waypoints: [{ name: 'Camp', lat: 25, lng: 30, terrain: 'rocky' }],
  legs: [],
  totals: { teamSize: 2, distanceKm: 10, travelHours: 3, travelDays: 1, waterLiters: 5, waterLitersPerPerson: 2.5, foodKg: 2 },
  updatedAt: '2026-12-04T00:00:00.000Z',
};

function ok(result: unknown) {
  return { data: { ok: true, result } };
}

beforeEach(() => {
  lensRunMock.mockReset();
  lensRunMock.mockImplementation(async (_domain: string, action: string) => {
    switch (action) {
      case 'nodeList': return ok({ nodes: [NODE], byKind: { water: 1 } });
      case 'sightingList': return ok({ sightings: [SIGHTING], count: 1, bySpecies: { 'Desert bighorn sheep': 1 } });
      case 'routeList': return ok({ routes: [ROUTE] });
      default: return ok({});
    }
  });
});

describe('desert F-cycle-4 — date-only sighting dates display as entered', () => {
  it('fmtDate keeps the entered calendar day', () => {
    expect(fmtDate('2026-12-04')).toBe('Dec 4, 2026');
  });

  it('the sighting row shows Dec 4, 2026 for a 2026-12-04 sighting', async () => {
    render(<WildlifeSightingLog />);
    expect(await screen.findByText('Dec 4, 2026')).toBeTruthy();
  });
});

describe('desert F-cycle-3 — resource nodes are editable', () => {
  it('Edit loads the node into the form and Save changes updates by id', async () => {
    render(<ResourceNodeMap />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit node Oasis well' }));
    expect((screen.getByPlaceholderText('Node name') as HTMLInputElement).value).toBe('Oasis well');
    fireEvent.change(screen.getByPlaceholderText('Node name'), { target: { value: 'Oasis well (north)' } });
    fireEvent.click(screen.getByRole('button', { name: /Save changes/ }));
    await waitFor(() => {
      const saveCall = lensRunMock.mock.calls.find((c) => c[1] === 'nodeSave');
      expect(saveCall).toBeTruthy();
      expect(saveCall?.[2]).toMatchObject({ id: 'node_1', name: 'Oasis well (north)' });
    });
  });
});

describe('desert F-cycle-6 — deletes confirm before firing', () => {
  it('node delete arms on first click and fires only on confirm', async () => {
    render(<ResourceNodeMap />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete node Oasis well' }));
    expect(lensRunMock.mock.calls.some((c) => c[1] === 'nodeDelete')).toBe(false);
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm delete node Oasis well' }));
    await waitFor(() => {
      expect(lensRunMock.mock.calls.some((c) => c[1] === 'nodeDelete')).toBe(true);
    });
  });

  it('sighting delete arms on first click and fires only on confirm', async () => {
    render(<WildlifeSightingLog />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete Desert bighorn sheep sighting' }));
    expect(lensRunMock.mock.calls.some((c) => c[1] === 'sightingDelete')).toBe(false);
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm delete Desert bighorn sheep sighting' }));
    await waitFor(() => {
      expect(lensRunMock.mock.calls.some((c) => c[1] === 'sightingDelete')).toBe(true);
    });
  });

  it('route delete arms on first click and fires only on confirm', async () => {
    render(<ExpeditionPlanner />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete route Sahara Crossing' }));
    expect(lensRunMock.mock.calls.some((c) => c[1] === 'routeDelete')).toBe(false);
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm delete route Sahara Crossing' }));
    await waitFor(() => {
      expect(lensRunMock.mock.calls.some((c) => c[1] === 'routeDelete')).toBe(true);
    });
  });
});
