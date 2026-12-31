/// <reference types="@testing-library/jest-dom/vitest" />
// Mine Long Section: each room sends what its forms hold.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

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

const fill = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const sent = (action: string) => lensRun.mock.calls.map((c: any[]) => c[0]).filter((s: any) => s?.action === action);
async function openRoom(name: string, firstField: string) {
  render(<LongSection />);
  await screen.findAllByText(/Estimate — hatched, not drilled/);
  fireEvent.click(screen.getByRole('button', { name }));
  await screen.findByLabelText(firstField);
}
const submitFor = (label: string) => fireEvent.submit(screen.getByLabelText(label).closest('form')!);

describe('long section rooms send what the forms hold', () => {
  it('Sites: record a site', async () => {
    await openRoom('Sites', 'Site name');
    fill('Site name', 'North pit');
    fill('Commodity', 'copper');
    fill('Production tonnes', '800');
    submitFor('Site name');
    await waitFor(() => expect(sent('site-add')).toHaveLength(1));
    expect(sent('site-add')[0].input).toMatchObject({ name: 'North pit', commodity: 'copper' });
  });

  it('Production: record equipment', async () => {
    await openRoom('Production', 'Equipment name');
    fill('Equipment name', 'Haul truck 7');
    fill('Engine hours', '1200');
    submitFor('Equipment name');
    await waitFor(() => expect(sent('equipment-add')).toHaveLength(1));
    expect(sent('equipment-add')[0].input).toMatchObject({ name: 'Haul truck 7' });
  });

  it('Safety/Permits: record an incident and a compliance entry', async () => {
    await openRoom('Safety/Permits', 'Incident date');
    fill('Incident date', '2026-12-30');
    fill('Incident description', 'Slip at the wash plant');
    submitFor('Incident description');
    await waitFor(() => expect(sent('incident-log')).toHaveLength(1));
    expect(sent('incident-log')[0].input).toMatchObject({ description: 'Slip at the wash plant' });

    fill('Permit number', 'NY-MIN-42');
    fill('Permit expiry', '2027-06-30');
    submitFor('Permit number');
    await waitFor(() => expect(sent('compliance-log')).toHaveLength(1));
    expect(JSON.stringify(sent('compliance-log')[0].input)).toContain('NY-MIN-42');
  });
});
