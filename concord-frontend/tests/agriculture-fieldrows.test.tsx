/** Field Rows: schematic honesty, draft state, no invented telemetry/imagery. */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within, fireEvent } from '@testing-library/react';

const boardRef = vi.hoisted(() => ({ current: null as unknown, failReload: false }));
const storeRef = vi.hoisted(() => ({ isError: false, refetch: null as null | ReturnType<typeof vi.fn> }));
const benchRef = vi.hoisted(() => ({ defer: false, resolvers: [] as Array<() => void> }));
const certRef = vi.hoisted(() => ({ items: [] as unknown[] }));
const legacyRef = vi.hoisted(() => ({ items: [] as unknown[], remove: null as null | ((id: string) => Promise<unknown>) }));
const wxRef = vi.hoisted(() => ({ defer: false, weatherResolvers: [] as Array<() => void>, sprayResolvers: [] as Array<() => void>, weatherPayload: null as unknown, sprayPayload: null as unknown }));
vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (spec: { action: string }) => {
    if (spec.action === 'fieldrows-board') return boardRef.failReload ? { data: { ok: false, error: 'down' } } : { data: { ok: true, result: boardRef.current } };
    if (spec.action === 'predict-yield') {
      const value = benchRef.resolvers.length === 0 ? 185 : 190;
      const payload = { data: { ok: true, result: { crop: 'corn', soilType: 'loam', acreage: 42, estimatedYieldPerAcre: value, totalYield: 7770, unit: 'bu', band: { low: 150, high: 220 }, historyAvg: null, historyCount: 0 } } };
      if (benchRef.defer) return new Promise((resolve) => { benchRef.resolvers.push(() => resolve(payload)); });
      return payload;
    }
    if (spec.action === 'weather-for-field') {
      const tempMax = wxRef.weatherResolvers.length === 0 ? 10 : 30;
      const payload = wxRef.weatherPayload ? { data: { ok: true, result: wxRef.weatherPayload } } : { data: { ok: true, result: {
        today: { date: '2026-06-01', isFieldLocalToday: false, tempMax, tempMin: 15, precipSum: 0, et0: 5 }, currentSoilMoisture: 0.2, currentSoilMoistureAt: '2026-06-01T00:00', stale: true, fetchedAt: '2026-06-01T05:00:00.000Z', timeZone: 'America/New_York',
        forecast7: [{ date: '2026-12-30', tempMax, tempMin: 15, precip: 0 }] } } };
      if (wxRef.defer) return new Promise((resolve) => { wxRef.weatherResolvers.push(() => resolve(payload)); });
      return payload;
    }
    if (spec.action === 'spray-window-advisor') {
      const payload = wxRef.sprayPayload ? { data: { ok: true, result: wxRef.sprayPayload } } : { data: { ok: true, result: {
        timeZone: 'America/Los_Angeles', timeBasis: 'hours are field-local wall time in America/Los_Angeles', stale: true, fetchedAt: '2026-06-01T05:00:00.000Z',
        nextWindow: { start: '2026-06-01T12:00', end: '2026-06-01T14:00', hours: 3, avgScore: 90 },
        hours: [{ time: '2026-06-01T02:00', tempF: 65, windMph: 4, precipProbPct: 0, rating: 'marginal', reasons: ['night-time inversion risk'] }] } } };
      if (wxRef.defer) return new Promise((resolve) => { wxRef.sprayResolvers.push(() => resolve(payload)); });
      return payload;
    }
    return { data: { ok: true, result: {} } };
  }),
}));
vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: (_domain: string, type: string) => ({
    items: type === 'Certification' ? certRef.items : type === 'Field' ? legacyRef.items : [], total: 0, isLoading: false, isError: storeRef.isError, isSample: false,
    create: vi.fn(async () => ({})), update: vi.fn(async () => ({})),
    remove: type === 'Field' && legacyRef.remove ? legacyRef.remove : vi.fn(async () => ({})), refetch: storeRef.refetch ?? vi.fn(),
  }),
}));

import FieldRows from '@/components/agriculture/FieldRows';

function emptyBoard() {
  return {
    generatedAt: '2026-12-24T00:00:00.000Z',
    basis: 'Counts are the caller domain field records only. Generic artifact records are a separate basis.',
    fields: [], zones: [], scouts: [], equipment: [], prescriptions: [],
    plantingPasses: [], harvestPasses: [], passLines: [], nitrogenPlans: [],
    imagery: [], tankMixes: [], workOrders: [], bins: [], greennessLayers: [],
    telemetrySyncs: [], costEntries: [], trialEntries: [], soilGrids: [], yieldMaps: [],
    counts: {
      fields: 0, totalAcres: 0, fieldsWithCoords: 0, zones: 0, scoutPins: 0, scoutHigh: 0,
      equipment: 0, draftPrescriptions: 0, approvedPrescriptions: 0, openWorkOrders: 0,
      plantingPasses: 0, harvestPasses: 0, harvestedBushelsRecorded: 0,
      grainStoredBushels: 0, grainCapacityBushels: 0, costEntries: 0, trialEntries: 0,
    },
  };
}
function populatedBoard() {
  const b = emptyBoard() as Record<string, unknown>;
  const field = { id: 'field_1', name: 'TEST North', acreage: 42, lat: 41.7, lng: -73.9, soilType: 'loam', currentCrop: 'corn' };
  b.fields = [field];
  b.prescriptions = [{ id: 'rx_1', fieldId: 'field_1', product: 'UAN-32', kind: 'nitrogen', flatRate: 180, unit: 'lbs/acre', status: 'draft', authoredBy: 'operator', createdAt: '2026-12-20T00:00:00.000Z' }];
  b.plantingPasses = [{ id: 'plant_1', fieldId: 'field_1', crop: 'corn', acresPlanted: 42, plantedAt: '2026-05-01T12:00:00.000Z' }];
  b.passLines = [{ id: 'plant_1', kind: 'planting', fieldId: 'field_1', crop: 'corn', at: '2026-05-01T12:00:00.000Z', acres: 42 }];
  b.equipment = [{
    id: 'eq_1', name: 'TEST Tractor', kind: 'tractor', make: '', model: '', hoursEngine: 1200,
    hasTelemetry: false, fuelLevelPct: null, defLevelPct: null, speedMph: null, status: 'idle',
    telemetryBasis: 'No telemetry recorded yet — levels unknown until an update or import is recorded.',
  }];
  b.greennessLayers = [{
    id: 'ndvi_1', fieldId: 'field_1', kind: 'greenness-proxy', isSatelliteImagery: false,
    latestIndex: 0.45, avgIndex: 0.42, peakIndex: 0.5, windowDays: 30, proxyClass: 'moderate',
    lat: 41.7, lng: -73.9, capturedAt: '2026-12-20T00:00:00.000Z', series: [{ date: '2026-12-20', value: 0.45 }],
    sourceLabel: 'Modelled greenness proxy from Open-Meteo archive soil moisture, temperature and radiation — not satellite NDVI imagery.',
  }];
  b.counts = { ...(b.counts as object), fields: 1, totalAcres: 42, fieldsWithCoords: 1, equipment: 1, draftPrescriptions: 1, plantingPasses: 1 };
  return b;
}

beforeEach(() => { boardRef.current = emptyBoard(); boardRef.failReload = false; storeRef.isError = false; storeRef.refetch = vi.fn(); benchRef.defer = false; benchRef.resolvers = []; certRef.items = []; wxRef.defer = false; wxRef.weatherResolvers = []; wxRef.sprayResolvers = []; wxRef.weatherPayload = null; wxRef.sprayPayload = null; });

describe('Agriculture field soil pH', () => {
  it('a new field can carry its soil pH from a soil test', async () => {
    const { lensRun } = await import('@/lib/api/client');
    render(<FieldRows room="fields" onRoomChange={vi.fn()} />);
    fireEvent.change(await screen.findByLabelText('New field name'), { target: { value: 'North 40' } });
    fireEvent.change(screen.getByLabelText('New field acres'), { target: { value: '40' } });
    fireEvent.change(screen.getByLabelText('New field soil pH'), { target: { value: '6.5' } });
    fireEvent.click(screen.getByRole('button', { name: /Add field record/ }));
    await waitFor(() => expect((lensRun as unknown as { mock: { calls: Array<[{ action: string; input?: Record<string, unknown> }]> } }).mock.calls.some(([c]) => c.action === 'field-create' && c.input?.ph === '6.5')).toBe(true));
  });
});

describe('Agriculture older field records', () => {
  it('an older field record can be deleted after a confirm', async () => {
    const remove = vi.fn(async () => ({}));
    legacyRef.items = [{ id: 'old1', title: 'TEST north plot', data: { name: 'TEST north plot', acreage: 4 } }];
    legacyRef.remove = remove;
    render(<FieldRows room="fields" onRoomChange={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete older record TEST north plot' }));
    expect(remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Delete older record TEST north plot' }));
    expect(remove).toHaveBeenCalledWith('old1');
    expect(screen.queryByText(/generic artifact basis/)).toBeNull();
    legacyRef.items = []; legacyRef.remove = null;
  });
});

describe('Agriculture Field Rows', () => {
  it('empty state is honest: rooms once, schematic labelled, no invented farm', async () => {
    render(<FieldRows room="fields" onRoomChange={vi.fn()} />);
    expect((await screen.findAllByText(/No fields yet/)).length).toBeGreaterThan(0);
    for (const room of ['Fields', 'Crops', 'Livestock', 'Equipment', 'Water', 'Harvest', 'Certifications', 'Map']) {
      expect(within(screen.getByRole('navigation', { name: 'Agriculture rooms' })).getAllByRole('button', { name: new RegExp(`^${room}$`) })).toHaveLength(1);
    }
    expect(screen.getByText('A pass line appears only when a planting or harvest pass is logged.')).toBeInTheDocument();
    expect(screen.getByText(/not satellite imagery and not a surveyed boundary/)).toBeInTheDocument();
    expect(screen.queryByText(/Willow Creek|Met Office|Sentinel-2 imagery,|1,240 acres/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Log a pass/ })).toBeNull();
    expect(screen.getByText(/Export scope: domain records only/)).toBeInTheDocument();
  });

  it('populated field: sole Log a pass, draft prescription applies nothing, proxy is not imagery', async () => {
    boardRef.current = populatedBoard();
    render(<FieldRows room="fields" onRoomChange={vi.fn()} />);
    expect(await screen.findByRole('button', { name: /Log a pass/ })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Log a pass/ })).toHaveLength(1);
    expect(screen.getByText(/Draft — not approved yet\. No rate applied until approved\./)).toBeInTheDocument();
    expect(screen.getByText(/not satellite NDVI imagery/)).toBeInTheDocument();
    expect(screen.queryByText(/live GPS feed is on|fuel 100%/i)).toBeNull();
    expect(screen.getByText(/Yield estimate/)).toBeInTheDocument();
    expect(screen.getByText(/not a guarantee/)).toBeInTheDocument();
  });

  it('audit27: generic room load error is not a false empty, counts unknown, retry offered', async () => {
    storeRef.isError = true;
    render(<FieldRows room="crops" onRoomChange={vi.fn()} />);
    expect(await screen.findByText(/could not be loaded/i)).toBeInTheDocument();
    expect(screen.getByText(/count unknown/i)).toBeInTheDocument();
    expect(screen.queryByText(/No crop records yet/i)).toBeNull();
    screen.getByRole('button', { name: /try again/i }).click();
    expect(storeRef.refetch).toHaveBeenCalled();
  });

  it('audit27 pass2: stale board reload error is shown, bench inputs required and unfilled', async () => {
    boardRef.current = populatedBoard();
    const { unmount } = render(<FieldRows room="fields" onRoomChange={vi.fn()} />);
    expect(await screen.findByRole('button', { name: /Log a pass/ })).toBeInTheDocument();
    expect((screen.getByLabelText('New field soil') as HTMLInputElement).value).toBe('');
    boardRef.failReload = true;
    screen.getByRole('button', { name: /Approve this prescription/ }).click();
    expect(await screen.findByText(/could not be reloaded|may be stale/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
    boardRef.failReload = false;
    unmount();
    render(<FieldRows room="crops" onRoomChange={vi.fn()} />);
    const soil = await screen.findByLabelText('Plan soil type') as HTMLInputElement;
    const crop = screen.getByLabelText('Season crop') as HTMLInputElement;
    expect(soil.required).toBe(true); expect(soil.value).toBe('');
    expect(crop.required).toBe(true); expect(crop.value).toBe('');
    expect((screen.getByLabelText('Plan last crop') as HTMLInputElement).required).toBe(true);
  });

  it('audit27 pass3: yield bench is keyed to its field; absent engine hours are not a recorded zero', async () => {
    const b = populatedBoard() as Record<string, unknown>;
    b.fields = [
      { id: 'field_1', name: 'TEST North', acreage: 42, lat: 41.7, lng: -73.9, soilType: 'loam', currentCrop: 'corn' },
      { id: 'field_2', name: 'TEST South', acreage: 10, lat: 41.6, lng: -73.8, soilType: 'loam', currentCrop: 'corn' },
    ];
    (b.equipment as Record<string, unknown>[])[0].hoursEngine = null;
    boardRef.current = b;
    const { unmount } = render(<FieldRows room="fields" onRoomChange={vi.fn()} />);
    (await screen.findByRole('button', { name: 'Estimate from records + model' })).click();
    expect(await screen.findByText(/185/)).toBeInTheDocument();
    screen.getByRole('button', { name: /TEST South · 10/ }).click();
    expect(await screen.findByRole('heading', { name: 'TEST South' })).toBeInTheDocument();
    expect(screen.queryByText(/185/)).toBeNull();
    unmount();
    render(<FieldRows room="equipment" onRoomChange={vi.fn()} />);
    expect(await screen.findByText(/engine hours not recorded/i)).toBeInTheDocument();
    expect(screen.queryByText(/0\.0 engine hours recorded/)).toBeNull();
  });

  it('equipment room never presents default fuel as measured', async () => {
    boardRef.current = populatedBoard();
    render(<FieldRows room="equipment" onRoomChange={vi.fn()} />);
    expect(await screen.findByText(/No telemetry recorded yet — fuel, DEF, speed and position are unknown/)).toBeInTheDocument();
    expect(screen.queryByText(/fuel 100%/i)).toBeNull();
  });

  it('audit27 pass4: bench clears after a record mutation; stale sync rows and lab denominators are named', async () => {
    const b = populatedBoard() as Record<string, unknown>;
    b.telemetrySyncs = [{ id: 'sync_1', equipmentId: 'eq_1', importedAt: '2026-12-20T00:00:00.000Z', rowsReceived: 1, rowsApplied: 0, rowsRejected: 0, rowsStale: 1, areaWorkedAcres: 0, protocol: null }];
    b.soilGrids = [{ id: 'grid_1', fieldId: 'field_1', sampleCount: 4, acresPerSample: 2.5, actualAcresPerSample: 10.5, densityBasis: '4 points over 42 recorded acres', generatedAt: '2026-12-20T00:00:00.000Z', pointsWithResults: 2, averages: { ph: 6, organicMatterPct: 4 }, averageCounts: { ph: 1, organicMatterPct: 2 }, averagesBasis: 'ph averaged over 1 point; organicMatterPct over 2 points' }];
    b.workOrders = [{ id: 'wo_1', fieldId: 'field_1', operation: 'Spray', kind: 'spray', status: 'scheduled', scheduledFor: '2026-12-31' }];
    boardRef.current = b;
    const { unmount } = render(<FieldRows room="fields" onRoomChange={vi.fn()} />);
    expect(await screen.findByText(/ph 6 \(n=1\)/)).toBeInTheDocument();
    expect(screen.getByText(/organicMatterPct 4 \(n=2\)/)).toBeInTheDocument();
    expect(screen.getByText(/Dec 31, 2026/)).toBeInTheDocument();
    (await screen.findByRole('button', { name: 'Estimate from records + model' })).click();
    expect(await screen.findByText(/185/)).toBeInTheDocument();
    screen.getByRole('button', { name: /Approve this prescription/ }).click();
    await waitFor(() => expect(screen.queryByText(/185/)).toBeNull());
    unmount();
    render(<FieldRows room="equipment" onRoomChange={vi.fn()} />);
    expect(await screen.findByText(/1 stale/)).toBeInTheDocument();
  });

  it('audit27 pass4: slower earlier bench run cannot overwrite the newer result', async () => {
    boardRef.current = populatedBoard();
    benchRef.defer = true;
    render(<FieldRows room="fields" onRoomChange={vi.fn()} />);
    const btn = await screen.findByRole('button', { name: 'Estimate from records + model' });
    btn.click(); btn.click();
    expect(benchRef.resolvers).toHaveLength(2);
    benchRef.resolvers[1]();
    expect(await screen.findByText(/190/)).toBeInTheDocument();
    benchRef.resolvers[0]();
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByText(/190/)).toBeInTheDocument();
    expect(screen.queryByText(/185/)).toBeNull();
  });

  it('audit27 pass5: weather/spray are keyed to their field and coords, loaded stamp stored, mutation clears', async () => {
    const b = populatedBoard() as Record<string, unknown>;
    b.fields = [
      { id: 'field_1', name: 'TEST North', acreage: 42, lat: 41.7, lng: -73.9, soilType: 'loam', currentCrop: 'corn' },
      { id: 'field_2', name: 'TEST South', acreage: 10, lat: 41.6, lng: -73.8, soilType: 'loam', currentCrop: 'corn' },
    ];
    boardRef.current = b;
    render(<FieldRows room="fields" onRoomChange={vi.fn()} />);
    (await screen.findByRole('button', { name: 'Load forecast' })).click();
    expect(await screen.findByText(/Modelled soil moisture/)).toBeInTheDocument();
    const sourceLine = screen.getByText(/Source: Open-Meteo forecast for/).textContent || '';
    expect(sourceLine).toContain('41.700, -73.900');
    screen.getByRole('button', { name: 'Spray window' }).click();
    expect(await screen.findByText(/Next modelled window opens/)).toBeInTheDocument();
    // Selecting another field must not re-attribute North weather/spray to South.
    screen.getByRole('button', { name: /TEST South · 10/ }).click();
    expect(await screen.findByRole('heading', { name: 'TEST South' })).toBeInTheDocument();
    expect(screen.queryByText(/Modelled soil moisture/)).toBeNull();
    expect(screen.queryByText(/Next modelled window opens/)).toBeNull();
    // Back on North the stored result returns with its original loaded stamp.
    screen.getByRole('button', { name: /TEST North · 42/ }).click();
    expect(await screen.findByText(/Modelled soil moisture/)).toBeInTheDocument();
    expect(screen.getByText(/Source: Open-Meteo forecast for/).textContent).toBe(sourceLine);
    // A record mutation invalidates weather/spray like the bench.
    screen.getByRole('button', { name: /Approve this prescription/ }).click();
    await waitFor(() => expect(screen.queryByText(/Modelled soil moisture/)).toBeNull());
    expect(screen.queryByText(/Next modelled window opens/)).toBeNull();
  });

  it('audit27 pass5: certification is not Expired on its expiry day (date-only day math)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      vi.setSystemTime(new Date(2026, 11, 30, 20, 0, 0)); // local evening of expiry day
      certRef.items = [{ id: 'cert_1', title: 'TEST GAP', data: { name: 'TEST GAP', certType: 'GAP', certBody: 'TEST Body', expiryDate: '2026-12-30' } }];
      boardRef.current = populatedBoard();
      render(<FieldRows room="certifications" onRoomChange={vi.fn()} />);
      expect(await screen.findByText(/TEST GAP/)).toBeInTheDocument();
      expect(screen.queryByText(/Expired Dec 30, 2026/)).toBeNull();
      expect(screen.getByText(/Expires Dec 30, 2026/)).toBeInTheDocument();
    } finally { vi.useRealTimers(); }
  });
  it('audit27 pass6: slower earlier weather load cannot overwrite newer; mutation in flight cannot resurrect', async () => {
    boardRef.current = populatedBoard();
    wxRef.defer = true;
    render(<FieldRows room="fields" onRoomChange={vi.fn()} />);
    const btn = await screen.findByRole('button', { name: 'Load forecast' });
    btn.click(); btn.click();
    expect(wxRef.weatherResolvers).toHaveLength(2);
    wxRef.weatherResolvers[1]();
    expect(await screen.findByText(/86°F/)).toBeInTheDocument();
    wxRef.weatherResolvers[0]();
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByText(/86°F/)).toBeInTheDocument();
    expect(screen.queryByText(/50°F \/ 59°F/)).toBeNull();
    // A record mutation while a spray load is in flight discards its result.
    screen.getByRole('button', { name: 'Spray window' }).click();
    expect(wxRef.sprayResolvers).toHaveLength(1);
    screen.getByRole('button', { name: /Approve this prescription/ }).click();
    await waitFor(() => expect(screen.queryByText(/86°F/)).toBeNull());
    wxRef.sprayResolvers[0]();
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText(/Next modelled window opens/)).toBeNull();
  });

  it('audit27 pass6: spray hours render field-local with the zone named; UTC-midnight cert expiry is its calendar day', async () => {
    boardRef.current = populatedBoard();
    const { unmount } = render(<FieldRows room="fields" onRoomChange={vi.fn()} />);
    (await screen.findByRole('button', { name: 'Spray window' })).click();
    expect(await screen.findByText(/Next modelled window opens/)).toBeInTheDocument();
    expect(screen.getAllByText(/America\/Los_Angeles/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/field-local/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Jun 1, 2 AM/)).toBeInTheDocument();
    unmount();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      vi.setSystemTime(new Date(2026, 11, 30, 20, 0, 0));
      certRef.items = [{ id: 'cert_1', title: 'TEST GAP', data: { name: 'TEST GAP', certType: 'GAP', certBody: 'TEST Body', expiryDate: '2026-12-30T00:00:00.000Z' } }];
      render(<FieldRows room="certifications" onRoomChange={vi.fn()} />);
      expect(await screen.findByText(/TEST GAP/)).toBeInTheDocument();
      expect(screen.queryByText(/Expired/)).toBeNull();
      expect(screen.getByText(/Expires Dec 30, 2026/)).toBeInTheDocument();
    } finally { vi.useRealTimers(); }
  });
  it('audit27 pass7: field switch discards in-flight weather; stale/fetched and soil as-of are named', async () => {
    const b = populatedBoard() as Record<string, unknown>;
    b.fields = [
      { id: 'field_1', name: 'TEST North', acreage: 42, lat: 41.7, lng: -73.9, soilType: 'loam', currentCrop: 'corn' },
      { id: 'field_2', name: 'TEST South', acreage: 10, lat: 41.6, lng: -73.8, soilType: 'loam', currentCrop: 'corn' },
    ];
    boardRef.current = b;
    wxRef.defer = true;
    render(<FieldRows room="fields" onRoomChange={vi.fn()} />);
    (await screen.findByRole('button', { name: 'Load forecast' })).click();
    expect(wxRef.weatherResolvers).toHaveLength(1);
    screen.getByRole('button', { name: /TEST South · 10/ }).click();
    expect(await screen.findByRole('heading', { name: 'TEST South' })).toBeInTheDocument();
    wxRef.weatherResolvers[0]();
    await new Promise((r) => setTimeout(r, 50));
    screen.getByRole('button', { name: /TEST North · 42/ }).click();
    expect(await screen.findByRole('heading', { name: 'TEST North' })).toBeInTheDocument();
    expect(screen.queryByText(/Modelled soil moisture/)).toBeNull();
    // A fresh load names the soil as-of hour and the stale upstream fetch.
    screen.getByRole('button', { name: 'Load forecast' }).click();
    wxRef.weatherResolvers[1]();
    expect(await screen.findByText(/Modelled soil moisture/)).toBeInTheDocument();
    expect(screen.getByText(/as of Jun 1, 2026, 12 AM field-local/)).toBeInTheDocument();
    expect(screen.getByText(/stale/i)).toBeInTheDocument();
    screen.getByRole('button', { name: 'Spray window' }).click();
    wxRef.sprayResolvers[0]();
    expect(await screen.findByText(/Next modelled window opens/)).toBeInTheDocument();
    expect(screen.getAllByText(/stale/i).length).toBeGreaterThan(1);
  });

  it('audit27 pass8: stale-dated weather is not Today, nulls never render 0, impossible soil moisture not >100%', async () => {
    boardRef.current = populatedBoard();
    wxRef.weatherPayload = {
      today: { date: '2020-01-01', isFieldLocalToday: false, tempMax: null, tempMin: null, precipSum: null, et0: null },
      currentSoilMoisture: 11, currentSoilMoistureAt: '2020-01-01T00:00', stale: true,
      fetchedAt: '2020-01-01T05:00:00.000Z', timeZone: 'America/New_York',
      forecast7: [
        { date: '2020-01-01', tempMax: null, tempMin: null, precip: null },
        { date: '2020-01-01', tempMax: null, tempMin: null, precip: null },
      ],
    };
    render(<FieldRows room="fields" onRoomChange={vi.fn()} />);
    (await screen.findByRole('button', { name: 'Load forecast' })).click();
    expect(await screen.findByText(/not field-local today/i)).toBeInTheDocument();
    expect(screen.queryByText(/^Today:/)).toBeNull();
    expect(screen.queryByText(/0°F \/ 0°F/)).toBeNull();
    expect(screen.queryByText(/1100% by volume/)).toBeNull();
    expect(screen.getByText(/Modelled soil moisture/)).toBeInTheDocument();
  });

  it('audit27 pass9: uncheckable-zone stale day is not Today, impossible daily not rendered', async () => {
    boardRef.current = populatedBoard();
    wxRef.weatherPayload = {
      today: { date: '2020-01-01', isFieldLocalToday: null, tempMax: 999, tempMin: 888, precipSum: -50, et0: -5 },
      currentSoilMoisture: 0.2, currentSoilMoistureAt: '2020-01-01T00:00', stale: true,
      fetchedAt: '2020-01-01T05:00:00.000Z', timeZone: 'Bogus/Zone',
      forecast7: [{ date: '2020-01-01', tempMax: 999, tempMin: 888, precip: -50 }],
    };
    render(<FieldRows room="fields" onRoomChange={vi.fn()} />);
    (await screen.findByRole('button', { name: 'Load forecast' })).click();
    expect(await screen.findByText(/could not be checked|not field-local today/i)).toBeInTheDocument();
    expect(screen.queryByText(/^Today[ (:]/)).toBeNull();
    expect(screen.queryByText(/1830|1630/)).toBeNull();
    expect(screen.queryByText(/-1\.97 in/)).toBeNull();
  });

  it('audit27 pass10: impossible/duplicate forecast days and garbage values are not rendered as days', async () => {
    boardRef.current = populatedBoard();
    wxRef.weatherPayload = {
      today: { date: '2026-02-30', isFieldLocalToday: null, tempMax: 'garbage', tempMin: true, precipSum: [], et0: {} },
      currentSoilMoisture: [], currentSoilMoistureAt: '2026-02-30T00:00', stale: true,
      fetchedAt: '2026-06-01T05:00:00.000Z', timeZone: 'America/New_York',
      forecast7: [
        { date: '2026-02-30', tempMax: 30, tempMin: 18, precip: 0 },
        { date: '2026-06-01', tempMax: 30, tempMin: 18, precip: 0 },
        { date: '2026-06-01', tempMax: 10, tempMin: 5, precip: 50 },
        { date: '2026-06-02', tempMax: 31, tempMin: 19, precip: 0 },
      ],
    };
    render(<FieldRows room="fields" onRoomChange={vi.fn()} />);
    (await screen.findByRole('button', { name: 'Load forecast' })).click();
    expect(await screen.findByText(/Jun 2, 2026/)).toBeInTheDocument();
    expect(screen.queryByText(/2026-02-30|Feb 30|Mar 2, 2026/)).toBeNull();
    expect(screen.queryByText(/Jun 1, 2026/)).toBeNull();
    expect(screen.queryByText(/0% by volume/)).toBeNull();
    expect(screen.queryByText(/^Today[ (:]/)).toBeNull();
  });

  it('audit27 pass11: DST nonexistent spray hour and soil as-of are not rendered ideal/attributed', async () => {
    boardRef.current = populatedBoard();
    wxRef.weatherPayload = {
      today: { date: '2027-03-14', isFieldLocalToday: false, tempMax: 20, tempMin: 10, precipSum: 0, et0: 3 },
      currentSoilMoisture: 0.2, currentSoilMoistureAt: '2027-03-14T02:00', stale: false,
      fetchedAt: '2027-03-14T05:00:00.000Z', timeZone: 'America/New_York',
      forecast7: [{ date: '2027-03-14', tempMax: 20, tempMin: 10, precip: 0 }],
    };
    wxRef.sprayPayload = {
      timeZone: 'America/New_York', elapsedCheckable: true, elapsedIdealHourCount: 0,
      nextWindow: { start: '2027-03-14T01:00', end: '2027-03-14T03:00', hours: 3, avgScore: 100 },
      hours: [
        { time: '2027-03-14T01:00', tempF: 70, windMph: 5, precipProbPct: 0, rating: 'ideal', reasons: [] },
        { time: '2027-03-14T02:00', tempF: 70, windMph: 5, precipProbPct: 0, rating: 'ideal', reasons: [] },
        { time: '2027-03-14T03:00', tempF: 70, windMph: 5, precipProbPct: 0, rating: 'ideal', reasons: [] },
      ],
    };
    render(<FieldRows room="fields" onRoomChange={vi.fn()} />);
    (await screen.findByRole('button', { name: 'Load forecast' })).click();
    expect(await screen.findByText(/Modelled soil moisture/)).toBeInTheDocument();
    expect(screen.queryByText(/20% by volume/)).toBeNull();
    screen.getByRole('button', { name: 'Spray window' }).click();
    expect(await screen.findByText(/nonexistent|never occurs|not scored/i)).toBeInTheDocument();
    expect(screen.queryByText(/for about 3h/)).toBeNull();
  });

  it('audit27 pass12: bogus-zone soil unattributed; fall-back repeated hour window named as real span', async () => {
    boardRef.current = populatedBoard();
    wxRef.weatherPayload = {
      today: { date: '2027-03-14', isFieldLocalToday: false, tempMax: 20, tempMin: 10, precipSum: 0, et0: 3 },
      currentSoilMoisture: 0.2, currentSoilMoistureAt: '2027-03-14T02:00', stale: false,
      fetchedAt: '2027-03-14T05:00:00.000Z', timeZone: 'Bogus/Zone',
      forecast7: [{ date: '2027-03-14', tempMax: 20, tempMin: 10, precip: 0 }],
    };
    wxRef.sprayPayload = {
      timeZone: 'America/New_York', elapsedCheckable: true, elapsedIdealHourCount: 0,
      nextWindow: { start: '2027-11-07T00:00', end: '2027-11-07T02:00', hours: 4, avgScore: 100 },
      hours: [
        { time: '2027-11-07T00:00', tempF: 70, windMph: 5, precipProbPct: 0, rating: 'ideal', reasons: [] },
        { time: '2027-11-07T01:00', tempF: 70, windMph: 5, precipProbPct: 0, rating: 'ideal', reasons: [] },
        { time: '2027-11-07T01:00', tempF: 70, windMph: 5, precipProbPct: 0, rating: 'ideal', reasons: [] },
        { time: '2027-11-07T02:00', tempF: 70, windMph: 5, precipProbPct: 0, rating: 'ideal', reasons: [] },
      ],
    };
    render(<FieldRows room="fields" onRoomChange={vi.fn()} />);
    (await screen.findByRole('button', { name: 'Load forecast' })).click();
    expect(await screen.findByText(/Modelled soil moisture/)).toBeInTheDocument();
    expect(screen.queryByText(/20% by volume/)).toBeNull();
    expect(screen.getByText(/not a known|unknown zone|Bogus\/Zone/i)).toBeInTheDocument();
    screen.getByRole('button', { name: 'Spray window' }).click();
    expect(await screen.findByText(/for about 4h/)).toBeInTheDocument();
    expect(screen.getAllByText(/repeated[^.]*fall-back|fall-back[^.]*repeated/i).length).toBeGreaterThan(0);
  });

  it('audit27 pass13: partial-hour spray window duration from instants named; skipped weather date not rendered as a day', async () => {
    boardRef.current = populatedBoard();
    wxRef.weatherPayload = {
      today: { date: '2011-12-31', isFieldLocalToday: false, tempMax: 30, tempMin: 18, precipSum: 0, et0: 4 },
      currentSoilMoisture: 0.2, currentSoilMoistureAt: '2011-12-31T00:00', stale: false,
      fetchedAt: '2011-12-31T05:00:00.000Z', timeZone: 'Pacific/Apia',
      forecast7: [
        { date: '2011-12-30', tempMax: 30, tempMin: 18, precip: 0 },
        { date: '2011-12-31', tempMax: 30, tempMin: 18, precip: 0 },
      ],
    };
    wxRef.sprayPayload = {
      timeZone: 'Australia/Lord_Howe', elapsedCheckable: true, elapsedIdealHourCount: 0,
      nextWindow: { start: '2027-04-04T00:00', end: '2027-04-04T02:00', hours: 3, avgScore: 100,
        startInstant: '2027-04-03T13:00:00.000Z', endInstant: '2027-04-03T16:30:00.000Z' },
      hours: [
        { time: '2027-04-04T00:00', tempF: 70, windMph: 5, precipProbPct: 0, rating: 'ideal', reasons: [] },
        { time: '2027-04-04T01:00', tempF: 70, windMph: 5, precipProbPct: 0, rating: 'ideal', reasons: [] },
        { time: '2027-04-04T02:00', tempF: 70, windMph: 5, precipProbPct: 0, rating: 'ideal', reasons: [] },
      ],
    };
    render(<FieldRows room="fields" onRoomChange={vi.fn()} />);
    (await screen.findByRole('button', { name: 'Load forecast' })).click();
    expect((await screen.findAllByText(/Dec 31, 2011/)).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Dec 30, 2011/)).toBeNull();
    expect(screen.getByText(/skipped|never occur/i)).toBeInTheDocument();
    screen.getByRole('button', { name: 'Spray window' }).click();
    expect(await screen.findByText(/for about 3\.5h/)).toBeInTheDocument();
    expect(screen.getByText(/partial/i)).toBeInTheDocument();
    expect(screen.queryByText(/for about 3h/)).toBeNull();
  });

  it('audit27 pass14: whole 2-hour fall-back renders no partial claim; skipped date named from server list, never a day', async () => {
    boardRef.current = populatedBoard();
    wxRef.weatherPayload = {
      today: { date: '2011-12-31', isFieldLocalToday: false, tempMax: 30, tempMin: 18, precipSum: 0, et0: 4 },
      currentSoilMoisture: 0.2, currentSoilMoistureAt: '2011-12-31T00:00', stale: false,
      fetchedAt: '2011-12-31T05:00:00.000Z', timeZone: 'Pacific/Apia',
      skippedForecastDays: ['2011-12-30'],
      forecast7: [
        { date: '2011-12-31', tempMax: 30, tempMin: 18, precip: 0 },
        { date: '2012-01-01', tempMax: 30, tempMin: 18, precip: 0 },
      ],
    };
    wxRef.sprayPayload = {
      timeZone: 'Antarctica/Troll', elapsedCheckable: true, elapsedIdealHourCount: 0,
      nextWindow: { start: '2027-10-31T00:00', end: '2027-10-31T03:00', hours: 6, avgScore: 100,
        startInstant: '2027-10-30T22:00:00.000Z', endInstant: '2027-10-31T04:00:00.000Z',
        partialTransitionLabels: ['2027-10-31T02:00'],
        repeatedHourLabels: ['2027-10-31T01:00', '2027-10-31T02:00'] },
      hours: ['2027-10-31T00:00', '2027-10-31T01:00', '2027-10-31T02:00',
        '2027-10-31T01:00', '2027-10-31T02:00', '2027-10-31T03:00']
        .map((time) => ({ time, tempF: 70, windMph: 5, precipProbPct: 0, rating: 'ideal', reasons: [] })),
    };
    render(<FieldRows room="fields" onRoomChange={vi.fn()} />);
    (await screen.findByRole('button', { name: 'Load forecast' })).click();
    expect((await screen.findAllByText(/Dec 31, 2011/)).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Dec 30, 2011/)).toBeNull();
    expect(screen.getByText(/skipped|never occur/i)).toBeInTheDocument();
    screen.getByRole('button', { name: 'Spray window' }).click();
    expect(await screen.findByText(/for about 6h/)).toBeInTheDocument();
    expect(screen.getAllByText(/repeated[^.]*fall-back|fall-back[^.]*repeated/i).length).toBeGreaterThan(0);
    expect(screen.queryByText(/partial/i)).toBeNull();
  });
});
