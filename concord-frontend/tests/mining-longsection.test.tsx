/// <reference types="@testing-library/jest-dom/vitest" />
// Mine Long Section (approved look 2026-12-22 08:56 ET). Rooms
// once, hatched estimate legend, selection agreement, gap warning,
// no invented site/person.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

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

describe('mine long section', () => {
  it('rooms once, hatched estimate legend, selected hole agrees, gap named', async () => {
    render(<LongSection />);
    await screen.findAllByText(/Estimate — hatched, not drilled/);
    for (const tab of ['Sites', 'Sections', 'Drilling', 'Production', 'Safety/Permits']) {
      expect(screen.getAllByRole('button', { name: tab })).toHaveLength(1);
    }
    expect(screen.getAllByText(/DH-01 TEST/).length).toBeGreaterThan(0);
    expect(screen.getByText(/gap 10–20 m not logged/)).toBeTruthy();
    expect(screen.getByText(/2% weighted grade/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/Kennecott|Mercer|DH-15|All changes saved/i);
    expect(lensRun).toHaveBeenCalledWith({ domain: 'mining', action: 'section-board', input: {}, inlineError: true });
  });

  it('drilling room has sole Save interval action and interval form', async () => {
    render(<LongSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'Drilling' }));
    expect(await screen.findByRole('button', { name: 'Save interval' })).toBeTruthy();
    expect(screen.getByLabelText('Interval from')).toBeTruthy();
    expect(screen.getByLabelText('Assay grade')).toBeTruthy();
  });

  it('raw error codes are humanised inline, never shown as codes', async () => {
    lensRun.mockImplementation(async (spec: any) => {
      if (spec.action === 'section-board') return { data: { ok: true, result: BOARD } };
      return { data: { ok: false, error: 'invalid_import' } };
    });
    render(<LongSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'Sites' }));
    fireEvent.change(await screen.findByLabelText('Site name'), { target: { value: 'X TEST' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record site' }));
    expect(await screen.findByText(/nothing was saved/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/invalid_import/);
  });

  it('safety room counts from records, MSHA external labelled', async () => {
    render(<LongSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'Safety/Permits' }));
    expect(await screen.findByText(/0 incidents recorded/)).toBeTruthy();
    expect(screen.getByText(/MSHA registry lookup \(external source\)/)).toBeTruthy();
  });
});

// ── AUDIT-18 send-back pins (fail on 17f6921ce) ────────────────────
describe('mine audit-18 frontend fixes', () => {
  it('P2-3 shallow-dip trace, differing collar RL and estimate stay inside plot', async () => {
    const shallow = { ...HOLE, id: 'dhS', name: 'DH-SHALLOW TEST', collarX: 0, collarZ: 100, azimuth: 90, dip: -10, totalDepth: 1000, loggedDepth: 1000,
      intervals: [{ id: 'ivS', from: 0, to: 1000, lithology: 'oxide', assayGrade: 2, recovery: 95 }] };
    const low = { ...HOLE, id: 'dhL', name: 'DH-LOW TEST', collarX: 50, collarZ: 0, azimuth: 90, dip: -90, totalDepth: 50, loggedDepth: 50,
      intervals: [{ id: 'ivL', from: 0, to: 50, lithology: 'oxide', assayGrade: 2, recovery: 95 }] };
    const board = { ...BOARD, totalHoles: 2, holes: [shallow, low], selectedHole: shallow,
      ruler: { unit: 'metres below datum RL 100m (highest collar)', datumZ: 100, minDepth: -20, maxDepth: 200, ticks: [-20, 0, 50, 100, 150, 200] },
      estimate: { ...BOARD.estimate, blocks: [{ cx: 985, cz: 115, grade: 2, isOre: true }] } };
    lensRun.mockImplementation(async (spec: any) => ({ data: { ok: true, result: spec.action === 'section-board' ? board : { note: 'Done.', board } } }));
    const { container } = render(<LongSection />);
    await screen.findAllByText(/Estimate — hatched, not drilled/);
    const nums = (el: Element, attrs: string[]) => attrs.map((a) => Number(el.getAttribute(a)));
    for (const line of container.querySelectorAll('svg line')) {
      const [x1, y1, x2, y2] = nums(line, ['x1', 'y1', 'x2', 'y2']);
      if (line.closest('pattern')) continue;
      expect(x1).toBeGreaterThanOrEqual(52); expect(x2).toBeLessThanOrEqual(896);
      expect(y1).toBeGreaterThanOrEqual(46); expect(y1).toBeLessThanOrEqual(426);
      expect(y2).toBeGreaterThanOrEqual(46); expect(y2).toBeLessThanOrEqual(426);
    }
    for (const rect of container.querySelectorAll('svg rect[fill="url(#estimate-hatch)"]')) {
      const [x, y, w, h] = nums(rect, ['x', 'y', 'width', 'height']);
      expect(x).toBeGreaterThanOrEqual(64); expect(x + w).toBeLessThanOrEqual(896);
      expect(y).toBeGreaterThanOrEqual(46); expect(y + h).toBeLessThanOrEqual(426);
    }
    const circles = [...container.querySelectorAll('svg circle')].map((c) => Number(c.getAttribute('cy')));
    expect(circles[1]).toBeGreaterThan(circles[0]); // lower collar RL plots lower
    expect(document.body.textContent).toMatch(/datum RL 100|highest collar/i);
  });

  it('P2-4 reclamation form seeded; phase-only update sends only phase', async () => {
    const board = { ...BOARD, selectedSite: { ...BOARD.selectedSite, reclamationPercent: 25,
      reclamation: { phase: 'planning', acresDisturbed: 40, acresReclaimed: 10, bondAmount: 5000, bondStatus: 'posted' } } };
    lensRun.mockImplementation(async (spec: any) => ({ data: { ok: true, result: spec.action === 'section-board' ? board
      : { reclamation: { ...board.selectedSite.reclamation, phase: 'completed' }, board } } }));
    render(<LongSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'Safety/Permits' }));
    expect((await screen.findByLabelText('Acres disturbed') as HTMLInputElement).value).toBe('40');
    expect((screen.getByLabelText('Acres reclaimed') as HTMLInputElement).value).toBe('10');
    expect((screen.getByLabelText('Reclamation phase') as HTMLSelectElement).value).toBe('planning');
    expect((screen.getByLabelText('Bond status') as HTMLSelectElement).value).toBe('posted');
    fireEvent.change(screen.getByLabelText('Reclamation phase'), { target: { value: 'completed' } });
    fireEvent.click(screen.getByRole('button', { name: 'Update reclamation' }));
    await screen.findByText(/Reclamation updated/);
    const call = lensRun.mock.calls.find((c: any[]) => c[0].action === 'reclamation-update');
    expect(call[0].input).toEqual({ siteId: 's1', phase: 'completed' });
  });

  it('P2-5 unassigned schedules/equipment labelled separate, not counted as site production', async () => {
    const board = { ...BOARD, production: { ...BOARD.production,
      schedules: [{ id: 'sc1', name: 'Assigned plan TEST', siteId: 's1', targetTonnage: 100, dailyCapacity: 10, dailyTarget: 10, daysToTarget: 10, feasible: true }],
      equipment: [{ id: 'eq1', name: 'Assigned truck TEST', kind: 'haul_truck', status: 'operating', siteId: 's1', engineHours: 10, utilization: 1, hoursToService: 90, serviceDue: false }],
      unassignedSchedules: [{ id: 'sc2', name: 'Orphan plan TEST', siteId: null, targetTonnage: 100, dailyCapacity: 10, dailyTarget: 10, daysToTarget: 10, feasible: true }],
      unassignedEquipment: [{ id: 'eq2', name: 'Orphan truck TEST', kind: 'haul_truck', status: 'operating', siteId: null, engineHours: 10, utilization: 1, hoursToService: 90, serviceDue: false }],
      equipmentOperating: 1 } };
    lensRun.mockImplementation(async (spec: any) => ({ data: { ok: true, result: spec.action === 'section-board' ? board : { note: 'Done.', board } } }));
    render(<LongSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'Production' }));
    expect(await screen.findByText(/Schedules \(1\)/)).toBeTruthy();
    expect(screen.getByText(/Equipment \(1 ·/)).toBeTruthy();
    expect(screen.getAllByText(/Unassigned — not attributed to Ridge TEST/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Orphan plan TEST/)).toBeTruthy();
    expect(screen.getByText(/Orphan truck TEST/)).toBeTruthy();
  });

  it('minor: dirty guard covers interval and numeric edits', async () => {
    render(<LongSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'Drilling' }));
    fireEvent.change(await screen.findByLabelText('Interval from'), { target: { value: '5' } });
    const ev = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
  });
});
