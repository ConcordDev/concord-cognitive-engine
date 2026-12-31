/// <reference types="@testing-library/jest-dom/vitest" />
// Mine Long Section — site and interval deletes ask on the page first.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
vi.mock('@/components/mining/MshaLookup', () => ({ MshaLookup: () => <div>MSHA lookup</div> }));
import { LongSection } from '@/components/mining/LongSection';

const HOLE = {
  id: 'dh1', name: 'DH-01 TEST', siteId: 's1', collarX: 0, collarY: 0, collarZ: 100,
  azimuth: 90, dip: -60, totalDepth: 100, intervalCount: 2, loggedDepth: 30, loggedLength: 20,
  weightedGrade: 2, gradeBasis: 'length-weighted assay grade over logged intervals only (gaps excluded)',
  warnings: ['gap 10–20 m not logged', 'unlogged 70 m below 30 m — trace stops at last saved interval'],
  intervals: [
    { id: 'iv1', from: 0, to: 10, lithology: 'oxide', assayGrade: 1, recovery: 95 },
    { id: 'iv2', from: 20, to: 30, lithology: 'fresh_ore', assayGrade: 3, recovery: 90 },
  ],
};
const BOARD = {
  totalSites: 1, totalHoles: 1, unassignedHoles: 0,
  sites: [{ id: 's1', name: 'Ridge TEST', kind: 'surface', commodity: 'copper', status: 'active', productionTonnes: 1200, incidentCount: 0, holeCount: 1, lat: null, lng: null }],
  selectedSite: { id: 's1', name: 'Ridge TEST', kind: 'surface', commodity: 'copper', status: 'active', productionTonnes: 1200, lat: null, lng: null, reclamation: null, reclamationPercent: null },
  holes: [HOLE], selectedHole: HOLE,
  ruler: { unit: 'metres below datum RL 100m (highest collar)', datumZ: 100, minDepth: 0, maxDepth: 100, ticks: [0, 20, 40, 60, 80, 100] },
  estimate: { hatched: true, label: 'Estimate — hatched, not drilled', method: 'inverse-distance-weighted block model from saved interval assays', blockSize: 15, cutoffGrade: 0.5, composites: 2, totalBlocks: 40, oreBlocks: 12, avgOreGrade: 1.8, blocks: [{ cx: 10, cz: 85, grade: 2, isOre: true }] },
  safety: { incidents: [], incidentCount: 0, seriousCount: 0, compliance: [], complianceCount: 0, violationCount: 0, overdueCount: 0 },
  production: { recordedTonnes: 1200, recordedBasis: 'operator-recorded production tonnes on the site record — not weighed or measured here', schedules: [], equipment: [], unassignedSchedules: [], unassignedEquipment: [], equipmentOperating: 0, serviceDueCount: 0 },
  note: 'Metric units (metres, tonnes, % grade as recorded). Block-model estimate is hatched, not drilled.',
};

beforeEach(() => {
  lensRun.mockReset();
  lensRun.mockImplementation(async (spec: any) => {
    const action = spec.action;
    if (action === 'section-board') return { data: { ok: true, result: BOARD } };
    return { data: { ok: true, result: { note: 'Done.', board: BOARD } } };
  });
});

const called = (a: string) => lensRun.mock.calls.filter(([s]) => s?.action === a).length;

describe('mine deletes ask first', () => {
  it('site delete: no window.confirm, Keep cancels, second press deletes', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm');
    render(<LongSection />);
    await screen.findAllByText(/Estimate — hatched, not drilled/);
    fireEvent.click(screen.getByRole('button', { name: 'Sites' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(called('site-delete')).toBe(0);
    fireEvent.click(within(screen.getByRole('alertdialog', { name: 'Delete site Ridge TEST?' })).getByRole('button', { name: 'Keep' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete site' }));
    await waitFor(() => expect(called('site-delete')).toBe(1));
    confirmSpy.mockRestore();
  });

  it('interval remove asks first', async () => {
    render(<LongSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'Drilling' }));
    const removes = await screen.findAllByRole('button', { name: 'Remove' });
    fireEvent.click(removes[0]);
    expect(called('drillhole-delete-interval')).toBe(0);
    const ask = screen.getByRole('alertdialog', { name: 'Remove interval 0–10m?' });
    fireEvent.click(within(ask).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(called('drillhole-delete-interval')).toBe(1));
  });
});

describe('permit renewals reach Productivity', () => {
  it('Add renewal to-do files a from-mine to-do due on the expiry date', async () => {
    const withPermit = { ...BOARD, safety: { ...BOARD.safety, compliance: [
      { id: 'c1', category: 'air_quality', status: 'active', permitNumber: 'AQ-77', expiryDate: '2027-03-01', isOverdue: false, daysUntilExpiry: 60 },
    ], complianceCount: 1 } };
    lensRun.mockImplementation(async (spec: any) =>
      spec.action === 'section-board' ? { data: { ok: true, result: withPermit } } : { data: { ok: true, result: { task: { id: 't1' } } } });
    render(<LongSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'Safety/Permits' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Add a renewal to-do for air quality to Productivity, due 2027-03-01' }));
    expect(await screen.findByRole('link', { name: 'Renewal to-do in Productivity' })).toHaveAttribute('href', '/lenses/productivity');
    const call = lensRun.mock.calls.find(([s]) => s.action === 'task-add')![0];
    expect(call).toMatchObject({ domain: 'productivity', inlineError: true, input: { dueDate: '2027-03-01', labels: ['from-mine'] } });
    expect(call.input.content).toBe('Renew air quality AQ-77 permit for Ridge TEST');
  });
});
