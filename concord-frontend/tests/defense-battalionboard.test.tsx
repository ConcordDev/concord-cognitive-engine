/**
 * Defense — Military Operations & Readiness contract.
 * Rooms once; planning-aid boundary standing; pillars derive from
 * records with basis printed; missing pillar not rated; fill only
 * where authorized stated; sole amber Confirm update; caption;
 * empty board invents no battalion.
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

import BattalionBoard from '@/components/defense/BattalionBoard';

const now = new Date().toISOString();
function boardFixture(over: Record<string, unknown> = {}) {
  return {
    basis: 'Counts are this account\u2019s Defense records only. Overall is the unweighted mean of pillars that have records — missing pillars are excluded and named, never defaulted.',
    safety: 'Planning aid — not an official command system. Do not enter classified information.',
    counts: {
      units: 1, personnel: 4, assets: 2, inServiceAssets: 2, operationalAssets: 1,
      training: 2, trainingCounted: 2, trainingComplete: 1,
      orders: 1, ordersAwaitingAck: 1, threats: 1, threatsActive: 1,
      supply: 2, supplyOpen: 1, supplyDelivered: 1,
      comms: 1, commsUnacknowledged: 1, tasks: 1, tasksComplete: 0, markers: 0,
      authorizedTotal: 4, unitsWithAuthorized: 1, unassignedPersonnel: 1,
    },
    readiness: {
      overallPct: 56, overallWords: 'Stretched',
      pillars: {
        personnel: { pct: 75, words: 'Ready with gaps', basis: '3 available of 4 personnel records' },
        equipment: { pct: 50, words: 'Stretched', basis: '1 operational/deployed of 2 in-service equipment records' },
        training: { pct: 50, words: 'Stretched', basis: '1 complete of 2 training records (cancelled excluded)' },
        logistics: { pct: 50, words: 'Stretched', basis: '1 delivered of 2 supply requests (cancelled excluded)' },
      },
      ratedPillars: ['personnel', 'equipment', 'training', 'logistics'],
      unratedPillars: [],
      meanAssetReadiness: 90, assetReadinessRecorded: 1, assetReadinessMissing: 1,
    },
    units: [{
      id: 'u1', name: 'TEST Alpha Company', kind: 'company', parentName: 'TEST Battalion HQ',
      commander: 'TEST CPT', firstSergeant: 'TEST 1SG', authorized: 4, phase: 'train',
      assignedPersonnel: 3, availablePersonnel: 2, fillPct: 75,
      equipmentTotal: 2, equipmentInService: 2, equipmentOperational: 1, equipmentPct: 50,
      trainingComplete: 1, trainingTotal: 2, trainingPct: 50,
    }],
    personnel: [], byAvailability: { available: 3, deployed: 0, transit: 0, leave: 1, unavailable: 0 },
    byRank: { SGT: 1, SPC: 1, PFC: 1, PV2: 1 }, byRole: { '11B Infantry': 3, '68W Combat Medic': 1 },
    unassignedPersonnel: [{ id: 'p4', name: 'TEST Four', unit: '' }],
    assets: [], assetByStatus: { operational: 1, maintenance: 1, deployed: 0, decommissioned: 0 },
    assetByType: { vehicle: { total: 1, operational: 1, maintenance: 0, deployed: 0, decommissioned: 0 }, comms: { total: 1, operational: 0, maintenance: 1, deployed: 0, decommissioned: 0 } },
    training: [{ id: 't1', title: 'TEST Field Exercise', unit: 'TEST Alpha Company', kind: 'field_exercise', date: '2026-12-30', status: 'scheduled', note: '' }],
    orders: [{ id: 'o1', title: 'TEST FRAGO 01', kind: 'FRAGO', issuedBy: 'TEST S-3', issuedAt: now, body: '', acknowledged: false, acknowledgedAt: null }],
    threats: [{ id: 'th1', name: 'TEST Watch Item', category: 'general', severity: 'high', status: 'watching', region: 'TEST Region', source: 'TEST S-2 report', note: '', lat: null, lon: null, history: [], createdAt: now }],
    threatBySeverity: { critical: 0, high: 1, medium: 0, low: 0 },
    threatByStatus: { watching: 1, engaged: 0, neutralized: 0 },
    supply: [], supplyByStatus: { requested: 1, approved: 0, in_transit: 0, delivered: 1, cancelled: 0 },
    supplyByCategory: { rations: 1, fuel: 1 },
    comms: [{ id: 'm1', channel: 'TEST BN Net', body: 'TEST check-in', precedence: 'routine', sender: 'TEST S-3', acknowledged: false, postedAt: now, classification: 'unclassified' }],
    tasks: [], taskByPhase: {}, taskByStatus: { pending: 1, in_progress: 0, complete: 0, blocked: 0 },
    markers: [], unmapped: { assets: [{ id: 'a2', label: 'TEST Comms 1' }], threats: [{ id: 'th1', label: 'TEST Watch Item' }] },
    ...over,
  };
}
function emptyBoard() {
  const b = boardFixture();
  return {
    ...b,
    counts: { units: 0, personnel: 0, assets: 0, inServiceAssets: 0, operationalAssets: 0, training: 0, trainingCounted: 0, trainingComplete: 0, orders: 0, ordersAwaitingAck: 0, threats: 0, threatsActive: 0, supply: 0, supplyOpen: 0, supplyDelivered: 0, comms: 0, commsUnacknowledged: 0, tasks: 0, tasksComplete: 0, markers: 0, authorizedTotal: 0, unitsWithAuthorized: 0, unassignedPersonnel: 0 },
    readiness: {
      overallPct: null, overallWords: 'No records — readiness cannot be derived',
      pillars: {
        personnel: { pct: null, words: 'No records — not rated', basis: 'No personnel records' },
        equipment: { pct: null, words: 'No records — not rated', basis: 'No in-service equipment records' },
        training: { pct: null, words: 'No records — not rated', basis: 'No training records' },
        logistics: { pct: null, words: 'No records — not rated', basis: 'No supply requests' },
      },
      ratedPillars: [], unratedPillars: ['personnel', 'equipment', 'training', 'logistics'],
      meanAssetReadiness: null, assetReadinessRecorded: 0, assetReadinessMissing: 0,
    },
    units: [], personnel: [], byAvailability: { available: 0, deployed: 0, transit: 0, leave: 0, unavailable: 0 },
    byRank: {}, byRole: {}, unassignedPersonnel: [], assets: [],
    assetByStatus: { operational: 0, maintenance: 0, deployed: 0, decommissioned: 0 }, assetByType: {},
    training: [], orders: [], threats: [], supply: [], comms: [], tasks: [], markers: [],
    supplyByStatus: { requested: 0, approved: 0, in_transit: 0, delivered: 0, cancelled: 0 }, supplyByCategory: {},
    unmapped: { assets: [], threats: [] },
  };
}

beforeEach(() => {
  mocks.lensRun.mockReset();
  mocks.lensRun.mockImplementation(async (spec: { action: string }) => {
    if (spec.action === 'readiness-board') return { data: { ok: true, result: boardFixture(), error: null } };
    return { data: { ok: true, result: {}, error: null } };
  });
});

describe('Battalion Board', () => {
  it('renders rooms once, boundary, pillars with basis, fill, caption, sole amber confirm', async () => {
    render(<BattalionBoard room="dashboard" onRoomChange={() => {}} />);
    await waitFor(() => expect(screen.getByText(/A unit's status changes only when an update is confirmed/)).toBeTruthy());
    for (const label of ['Dashboard', 'Units', 'Personnel', 'Equipment', 'Training', 'Orders', 'Logistics', 'Intelligence', 'Contracts']) {
      expect(screen.getAllByRole('button', { name: label })).toHaveLength(1);
    }
    expect(screen.getByText(/Planning aid — not an official command system\. Do not enter classified information/)).toBeTruthy();
    expect(screen.getAllByText('Stretched').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/56% across 4 of 4 pillars/)).toBeTruthy();
    expect(screen.getByText(/3 available of 4 personnel records/)).toBeTruthy();
    expect(screen.getByText(/1 operational\/deployed of 2 in-service equipment records/)).toBeTruthy();
    expect(screen.getAllByText(/3 assigned \/ 4 authorized/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/75% fill/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Awaiting ack/)).toBeTruthy();
    expect(screen.getByText(/Source: TEST S-2 report/)).toBeTruthy();
    expect(screen.getByText(/Days of supply are not recorded, so none are shown/)).toBeTruthy();
    const primary = screen.getByRole('button', { name: /Confirm update/ });
    expect((primary as HTMLElement).style.backgroundColor).toBe('rgb(217, 154, 38)');
    await waitFor(() => expect(primary).not.toBeDisabled());
    expect(screen.queryByText(/2ND BATTALION|JRTC|MGRS|All systems normal/)).toBeNull();
  });

  it('form hints are examples, never TEST data', async () => {
    let seen = 0;
    for (const room of ['units', 'personnel', 'equipment', 'training', 'orders', 'logistics', 'intelligence'] as const) {
      const { unmount } = render(<BattalionBoard room={room} onRoomChange={() => {}} />);
      await screen.findByRole('navigation', { name: 'Defense rooms' });
      seen += (await screen.findAllByPlaceholderText(/^e\.g\. /)).length;
      for (const el of Array.from(document.querySelectorAll('[placeholder]'))) {
        expect(el.getAttribute('placeholder')).not.toMatch(/^TEST\b/);
      }
      unmount();
    }
    expect(seen).toBeGreaterThan(10);
  });

  it('empty board is honest: no battalion, no percentage, pillars not rated', async () => {
    mocks.lensRun.mockImplementation(async () => ({ data: { ok: true, result: emptyBoard(), error: null } }));
    render(<BattalionBoard room="dashboard" onRoomChange={() => {}} />);
    await waitFor(() => expect(screen.getByText(/No records — readiness cannot be derived/)).toBeTruthy());
    expect(screen.getByText(/No percentage derived/)).toBeTruthy();
    expect(screen.getAllByText(/No records — not rated/).length).toBe(4);
    expect(screen.getByText(/No units on the board/)).toBeTruthy();
    expect(screen.getByText(/No personnel records\. Strength, fill, and the personnel pillar stay unrated/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Confirm update/ })).toBeNull();
  });

  it('contracts room loads nothing until searched and page-sum basis is printed', async () => {
    render(<BattalionBoard room="contracts" onRoomChange={() => {}} />);
    await waitFor(() => expect(screen.getByText(/No contract search run yet/)).toBeTruthy());
    expect(screen.getByText(/Live USAspending\.gov search, Department of Defense awarding agency/)).toBeTruthy();
    expect(screen.getByText(/page sum is the returned page only/)).toBeTruthy();
    expect(screen.getByText(/no contract is claimed to support this unit/)).toBeTruthy();
  });

  it('intelligence room schematic names unmapped and source provenance', async () => {
    render(<BattalionBoard room="intelligence" onRoomChange={() => {}} />);
    await waitFor(() => expect(screen.getByText(/SCHEMATIC — recorded coordinates only/)).toBeTruthy());
    expect(screen.getByText(/Unmapped: 1 equipment, 1 watchlist item\(s\)/)).toBeTruthy();
    expect(screen.getByText(/Source: TEST S-2 report/)).toBeTruthy();
    expect(screen.getByText(/operator record changes, not intelligence assessments/)).toBeTruthy();
  });
});
