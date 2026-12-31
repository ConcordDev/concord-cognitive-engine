/**
 * /lenses/agriculture — four-UX-state contract for Field Rows.
 * Loading / error-with-working-retry / empty-with-CTA / populated,
 * driven by the real board channel (lensRun fieldrows-board) plus the
 * generic artifact lists. No fabricated data in any state.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, waitFor, screen } from '@testing-library/react';
import React from 'react';

const boardState = vi.hoisted(() => ({ mode: 'empty' as 'loading' | 'error' | 'empty' | 'populated', calls: 0 }));
const legacyItems = vi.hoisted(() => ({ current: [] as unknown[] }));

function emptyBoard() {
  return {
    generatedAt: '2026-12-24T00:00:00.000Z', basis: 'Domain records only; generic records separate.',
    fields: [], zones: [], scouts: [], equipment: [], prescriptions: [], plantingPasses: [],
    harvestPasses: [], passLines: [], nitrogenPlans: [], imagery: [], tankMixes: [],
    workOrders: [], bins: [], greennessLayers: [], telemetrySyncs: [], costEntries: [],
    trialEntries: [], soilGrids: [], yieldMaps: [],
    counts: {
      fields: 0, totalAcres: 0, fieldsWithCoords: 0, zones: 0, scoutPins: 0, scoutHigh: 0,
      equipment: 0, draftPrescriptions: 0, approvedPrescriptions: 0, openWorkOrders: 0,
      plantingPasses: 0, harvestPasses: 0, harvestedBushelsRecorded: 0,
      grainStoredBushels: 0, grainCapacityBushels: 0, costEntries: 0, trialEntries: 0,
    },
  };
}
vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (spec: { action: string }) => {
    if (spec.action !== 'fieldrows-board') return { data: { ok: true, result: {} } };
    boardState.calls++;
    if (boardState.mode === 'loading') return new Promise(() => {});
    if (boardState.mode === 'error') return { data: { ok: false, error: 'offline', result: null } };
    if (boardState.mode === 'populated') {
      const b = emptyBoard() as Record<string, unknown>;
      b.fields = [{ id: 'field_1', name: 'North 40', acreage: 40, lat: null, lng: null, soilType: 'loam', currentCrop: 'corn' }];
      b.counts = { ...(b.counts as object), fields: 1, totalAcres: 40 };
      return { data: { ok: true, result: b } };
    }
    return { data: { ok: true, result: emptyBoard() } };
  }),
}));
vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: (_domain: string, type: string) => ({
    items: type === 'Field' ? legacyItems.current : [], total: 0, isLoading: false,
    isError: false, error: null, isSeeding: false, isSample: false, refetch: vi.fn(),
    create: vi.fn(async () => ({})), update: vi.fn(async () => ({})), remove: vi.fn(async () => ({})),
  }),
}));
vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => React.createElement('div', null, children),
}));
vi.mock('@/components/lens/CrossLensRecentsPanel', () => ({ CrossLensRecentsPanel: () => null }));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/hooks/useRealtimeLens', () => ({ useRealtimeLens: () => ({ latestData: null, isLive: false, lastUpdated: null, alerts: [], insights: [] }) }));

import AgricultureLens from '@/app/lenses/agriculture/page';

beforeEach(() => { boardState.mode = 'empty'; boardState.calls = 0; legacyItems.current = []; });

describe('agriculture Field Rows — four UX states', () => {
  it('LOADING: plain loading words, no invented fields', async () => {
    boardState.mode = 'loading';
    render(<AgricultureLens />);
    expect(await screen.findByText(/Loading your field records/)).toBeInTheDocument();
    expect(screen.queryByText(/North 40|Willow Creek/)).toBeNull();
  });

  it('ERROR: plain failure with a working Try again that re-fetches and recovers', async () => {
    boardState.mode = 'error';
    render(<AgricultureLens />);
    expect(await screen.findByText(/Field records could not be loaded/)).toBeInTheDocument();
    const before = boardState.calls;
    boardState.mode = 'empty';
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(boardState.calls).toBeGreaterThan(before));
    expect((await screen.findAllByText(/No fields yet/)).length).toBeGreaterThan(0);
  });

  it('EMPTY: honest empty with add-field CTA and pass-line caption', async () => {
    render(<AgricultureLens />);
    expect((await screen.findAllByText(/No fields yet/)).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Add field record' })).toBeInTheDocument();
    expect(screen.getByText('A pass line appears only when a planting or harvest pass is logged.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Log a pass/ })).toBeNull();
  });

  it('POPULATED: real field row, counts reconcile, legacy basis labelled', async () => {
    boardState.mode = 'populated';
    legacyItems.current = [{
      id: 'legacy_1', title: 'Old Home Place',
      data: { name: 'Old Home Place', type: 'Field', status: 'growing', acreage: 12, currentCrop: 'wheat' },
    }];
    render(<AgricultureLens />);
    expect((await screen.findAllByText(/North 40/)).length).toBeGreaterThan(0);
    expect(screen.getByText(/1 field · 40\.0 acres recorded/)).toBeInTheDocument();
    expect(screen.getAllByText(/legacy field record/).length).toBeGreaterThan(0);
    expect(screen.getByText(/not summed into the map or acreage totals/)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Log a pass/ })).toHaveLength(1);
  });
});
