/// <reference types="@testing-library/jest-dom/vitest" />
// Earth, the Flag Line: no invented place or reading, tape tied only by the
// server, visits written without signal kept and sent once.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';

const s = vi.hoisted(() => ({
  places: [] as Record<string, unknown>[], visits: [] as Record<string, unknown>[], failed: false, oldEmissions: [] as Record<string, unknown>[],
  createPlace: vi.fn(), createVisit: vi.fn(), update: vi.fn(), remove: vi.fn(), refetch: vi.fn(), run: vi.fn(), map: null as null | Record<string, unknown>,
}));
vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: (_d: string, type: string) => ({ items: type === 'Site' ? s.places : type === 'CarbonEntry' ? s.oldEmissions : s.visits, isLoading: false, isError: s.failed, refetch: s.refetch, create: type === 'Site' ? s.createPlace : s.createVisit, update: s.update, remove: s.remove }),
}));
vi.mock('@/lib/api/client', () => ({ lensRun: s.run }));
vi.mock('next/dynamic', () => ({ default: (load: () => Promise<unknown>) => (String(load).includes('RoomMap') ? () => null : (props: Record<string, unknown>) => { s.map = props; return null; }) }));
for (const f of ['CarbonWorkbenchPanel', 'ComplianceDiversionPanel', 'FieldMonitoringPanel', 'WatchPanel']) vi.doMock(`@/components/environment/${f}`, () => ({ [f]: () => <p>{f}</p> }));
vi.doMock('@/components/environment/FieldOpsPanel', () => ({ FieldOpsPanel: ({ kind }: { kind: string }) => <p>records: {kind}</p> }));
const { default: FlagLine } = await import('@/components/environment/FlagLine');
const { default: MapView } = await import('@/components/common/MapView');

const item = (id: string, data: Record<string, unknown>, title = String(data.name ?? id)) => ({ id, title, data, version: 1, meta: { tags: [], status: 'active', visibility: 'private' }, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' });
const creek = item('p1', { name: 'TEST creek', kit: 'air-water', lat: 41.7, lon: -73.9, notes: 'Park by the gate' });
const NOW = { latitude: 41.7, longitude: -73.9, askedAt: '2026-12-23T14:00:00Z', cards: {
  weather: { ok: true, sky: 'Overcast', temperatureC: 10, feelsLikeC: 7, humidityPct: 60, windKmh: 16.09344, windFromDeg: 270, uvIndex: 1, sunrise: '2026-12-23T12:20:00Z', sunset: '2026-12-23T21:30:00Z', timeZone: 'America/New_York', readAt: new Date(Date.now() - 5 * 60000).toISOString(), source: 'Open-Meteo', sourceUrl: 'https://open-meteo.com/' },
  air: { ok: true, aqi: 31, category: 'Good', pm25: 7, readAt: null, readAtLocal: '2026-12-23T09:00', source: 'CAMS', sourceUrl: 'https://x.test' },
  river: { ok: true, gauges: [{ id: '01', name: 'WAPPINGER CREEK', km: 4, latitude: 41.6, longitude: -73.8, flowCfs: 88, readAt: new Date().toISOString(), url: 'https://x.test/01' }], readAt: null, source: 'USGS', sourceUrl: 'https://x.test' },
  quakes: { ok: true, radiusKm: 300, since: '2026-12-16', events: [], readAt: new Date().toISOString(), source: 'USGS', sourceUrl: 'https://x.test' },
  tide: { ok: false, reason: 'none_near' },
} };
const answers = (map: Record<string, unknown>) => s.run.mockImplementation(async ({ domain, name }: { domain: string; name: string }) => { const r = map[`${domain}.${name}`]; if (r === undefined) return { data: { ok: false, error: 'usgs unreachable: private IP' } }; return { data: { ok: true, result: r } }; });
const room = (name: string) => fireEvent.click(screen.getByRole('tab', { name }));
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  localStorage.clear(); localStorage.setItem('earth-units', '"metric"'); window.history.replaceState(null, '', '/lenses/environment');
  s.places = []; s.visits = []; s.oldEmissions = []; s.failed = false; s.map = null;
  for (const f of [s.createPlace, s.createVisit, s.update, s.remove, s.refetch, s.run]) f.mockReset();
  s.createPlace.mockResolvedValue({ artifact: { id: 'p9' } }); s.createVisit.mockResolvedValue({ artifact: { id: 'v9' } }); s.update.mockResolvedValue({}); s.remove.mockResolvedValue({});
  s.refetch.mockImplementation(async () => ({ data: { artifacts: s.visits } }));
  answers({ 'environment.place-now': NOW });
});

describe('places', () => {
  it('opens with nothing made up and asks no source about a place nobody chose', () => {
    render(<FlagLine />);
    expect(screen.getByText('Flag your first place')).toBeInTheDocument();
    expect(screen.queryByText(/California|94110/)).not.toBeInTheDocument();
    expect(s.run).not.toHaveBeenCalled();
    expect(screen.getAllByRole('tab')).toHaveLength(6);
  });
  it('saves a place with only a name, and never fills in a location', async () => {
    render(<FlagLine />); room('Places');
    fireEvent.click(screen.getByRole('button', { name: 'Save place' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Give the place a name.');
    type('Place name', 'TEST creek'); type('Latitude', '41');
    fireEvent.click(screen.getByRole('button', { name: 'Save place' }));
    expect(screen.getByLabelText('Longitude')).toHaveAttribute('aria-invalid', 'true');
    type('Latitude', '');
    fireEvent.click(screen.getByRole('button', { name: 'Save place' }));
    await waitFor(() => expect(s.createPlace).toHaveBeenCalled());
    expect(s.createPlace.mock.calls[0][0].data).toMatchObject({ name: 'TEST creek', lat: null, lon: null });
    expect(await screen.findByText('Place saved.')).toBeInTheDocument();
  });
  it('says so when a place did not reach the server', async () => {
    s.createPlace.mockRejectedValue(new Error('down'));
    render(<FlagLine />); room('Places'); type('Place name', 'TEST creek');
    fireEvent.click(screen.getByRole('button', { name: 'Save place' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('nothing was saved');
    expect(screen.getByLabelText('Place name')).toHaveValue('TEST creek');
  });
  it('a pin on the map fills the form', async () => {
    render(<FlagLine />);
    fireEvent.click(screen.getByRole('button', { name: 'Drop a pin' }));
    expect(s.map!.placing).toBe(true);
    act(() => (s.map!.onPin as (p: object) => void)({ lat: 41.5, lon: -73.5 }));
    expect(screen.getByLabelText('Latitude')).toHaveValue('41.5');
    expect(s.map!.placing).toBe(false);
  });
  it('searches, sorts and imports a file, skipping what is already here', async () => {
    s.places = [creek, item('p2', { name: 'Alder stand', kit: 'woods', lat: null, lon: null })];
    render(<FlagLine />); room('Places');
    type('Search places', 'gate');
    expect(screen.queryByText('Alder stand')).not.toBeInTheDocument();
    type('Search places', 'nowhere');
    expect(screen.getByText('No place matches.')).toBeInTheDocument();
    const file = { text: async () => '<gpx><wpt lat="41.7" lon="-73.9"><name>TEST creek</name></wpt><wpt lat="42" lon="-74"><name>Ridge</name></wpt></gpx>' };
    fireEvent.change(screen.getByLabelText('Places file'), { target: { files: [file] } });
    expect(await screen.findByText(/1 of 2 places added. 1 skipped/)).toBeInTheDocument();
    expect(s.createPlace.mock.calls[0][0].data).toMatchObject({ name: 'Ridge', lat: 42, lon: -74 });
  });
});

describe('now, here', () => {
  const pick = () => { render(<FlagLine />); act(() => (s.map!.onChoose as (id: string) => void)('p1')); };
  it('reads the chosen place on its own, with sources, and switches units', async () => {
    s.places = [creek]; pick();
    expect(await screen.findByText('10 °C')).toBeInTheDocument();
    expect(s.run.mock.calls[0][0]).toMatchObject({ domain: 'environment', name: 'place-now', input: { latitude: 41.7, longitude: -73.9 } });
    expect(screen.getByText('WAPPINGER CREEK')).toBeInTheDocument();
    expect(screen.getByText(/No tide station within 80 km/)).toBeInTheDocument();
    expect(screen.getByText(/None of magnitude 2.5 or more within 300 km/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'US' }));
    expect(screen.getByText('50 °F')).toBeInTheDocument();
    expect(screen.getByText('10 mph from W')).toBeInTheDocument();
    expect(screen.getByText('88 cu ft/s')).toBeInTheDocument();
  });
  it('shows the quick sources at once and fills in a slow one when it arrives', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const slow = { ...NOW, cards: { ...NOW.cards, weather: { ok: false, reason: 'over_limit' }, river: { ok: false, reason: 'still_reading' } } };
      s.run.mockResolvedValueOnce({ data: { ok: true, result: slow } }); s.places = [creek]; pick();
      expect(await screen.findByText(/Still reading/)).toBeInTheDocument();
      expect(screen.getByText(/given out all its free readings/)).toBeInTheDocument();
      expect(screen.getByText('31')).toBeInTheDocument();
      await act(async () => { await vi.advanceTimersByTimeAsync(2100); });
      expect(await screen.findByText('WAPPINGER CREEK')).toBeInTheDocument();
      expect(s.run).toHaveBeenCalledTimes(2);
    } finally { vi.useRealTimers(); }
  });
  it('hides server words when nothing answers', async () => {
    answers({}); s.places = [creek]; pick();
    expect(await screen.findByRole('alert')).toHaveTextContent('That source did not answer');
    expect(document.body.textContent).not.toMatch(/private IP|unreachable/);
  });
  it('puts the next visit in Calendar through the same action an agent uses', async () => {
    answers({ 'environment.place-now': NOW, 'calendar.events-create': { event: {} } }); s.places = [creek]; pick();
    fireEvent.click(screen.getByRole('button', { name: 'Add to Calendar' }));
    expect(screen.getByText('Pick a day and time.')).toBeInTheDocument();
    type('Next visit', '2027-01-04T09:00');
    fireEvent.click(screen.getByRole('button', { name: 'Add to Calendar' }));
    expect(await screen.findByText(/In your calendar/)).toBeInTheDocument();
    expect(s.run.mock.calls.at(-1)![0]).toMatchObject({ domain: 'calendar', name: 'events-create', input: { title: 'Visit TEST creek' } });
    expect(screen.getByRole('link', { name: 'Plan it with ConKay' }).getAttribute('href')).toContain('TEST%20creek');
  });
  it('asks before deleting a place', async () => {
    s.places = [creek]; pick();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(s.remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(s.remove).toHaveBeenCalledWith('p1'));
  });
  it('finds a town, and says when search is down', async () => {
    answers({ 'atlas.nominatim-geocode': { places: [{ displayName: 'Beacon, New York', latitude: 41.5, longitude: -73.97 }] } });
    render(<FlagLine />); type('Find a town, park or address', 'beacon'); fireEvent.click(screen.getByRole('button', { name: 'Find' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Beacon, New York' }));
    expect(s.map!.goTo).toEqual({ lat: 41.5, lon: -73.97 });
    // The hit fills the New place form too, so it works without the 3D map.
    expect(screen.getByLabelText('Place name')).toHaveValue('Beacon');
    expect(screen.getByLabelText('Latitude')).toHaveValue('41.5');
    expect(screen.getByLabelText('Longitude')).toHaveValue('-73.97');
    answers({}); type('Find a town, park or address', 'x'); fireEvent.click(screen.getByRole('button', { name: 'Find' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Place search did not answer');
  });
});

describe('field log', () => {
  const write = async () => { render(<FlagLine />); fireEvent.click(screen.getByRole('button', { name: 'Log a visit' })); type('What you saw', 'TEST water clear'); fireEvent.click(screen.getByRole('button', { name: 'Save visit' })); };
  it('ties the tape only after the server confirms', async () => {
    s.places = [creek]; await write();
    expect(await screen.findByText('Saved. The tape is tied.')).toBeInTheDocument();
    expect(s.createVisit.mock.calls[0][0].data).toMatchObject({ kind: 'field-visit', placeId: 'p1', notes: 'TEST water clear' });
    expect(screen.getByLabelText('What you saw')).toHaveValue('');
  });
  it('keeps a visit written without signal, then sends it once', async () => {
    s.places = [creek]; s.createVisit.mockRejectedValue(new Error('Network Error')); await write();
    expect(await screen.findByText(/One visit is on this device only/)).toBeInTheDocument();
    expect(screen.queryByText(/tape is tied/)).not.toBeInTheDocument();
    s.createVisit.mockReset(); s.createVisit.mockResolvedValue({});
    await act(async () => { window.dispatchEvent(new Event('online')); });
    await waitFor(() => expect(screen.queryByText(/on this device only/)).not.toBeInTheDocument());
    expect(s.createVisit).toHaveBeenCalledTimes(1);
    expect(JSON.parse(localStorage.getItem('earth-waiting-visits')!)).toEqual([]);
  });
  it('keeps a visit at once when the device knows it is offline', async () => {
    const net = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    s.places = [creek]; s.createVisit.mockImplementation(() => new Promise(() => undefined)); await write();
    expect(await screen.findByText(/One visit is on this device only/)).toBeInTheDocument();
    expect(s.createVisit).not.toHaveBeenCalled();
    net.mockRestore();
  });
  it('does not save twice when the first try did arrive', async () => {
    s.places = [creek]; s.visits = [item('v1', { kind: 'field-visit', placeId: 'p1', placeName: 'TEST creek', date: '2026-12-01', notes: 'n', clientKey: 'k1' })];
    localStorage.setItem('earth-waiting-visits', JSON.stringify([{ key: 'k1', title: 't', data: { placeId: 'p1', placeName: 'TEST creek', date: '2026-12-01', notes: 'n' } }]));
    render(<FlagLine />);
    await waitFor(() => expect(localStorage.getItem('earth-waiting-visits')).toBe('[]'));
    expect(s.createVisit).not.toHaveBeenCalled();
  });
  it("leaves another account's waiting visits alone", async () => {
    localStorage.setItem('earth-waiting-visits', JSON.stringify([{ key: 'k2', title: 't', data: { placeId: 'someone-else', placeName: 'x', date: '2026-12-01', notes: 'private' } }]));
    s.places = [creek]; render(<FlagLine />); await act(async () => { window.dispatchEvent(new Event('online')); });
    expect(s.createVisit).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toContain('private');
    expect(localStorage.getItem('earth-waiting-visits')).toContain('k2');
  });
  it('a refusal from the server keeps the words and is not called offline', async () => {
    s.places = [creek]; s.createVisit.mockRejectedValue(Object.assign(new Error('422'), { response: { status: 422 } })); await write();
    expect(await screen.findByRole('alert')).toHaveTextContent('Nothing was saved');
    expect(screen.getByLabelText('What you saw')).toHaveValue('TEST water clear');
  });
  it('changes and deletes a visit', async () => {
    s.places = [creek]; s.visits = [item('v1', { kind: 'field-visit', placeId: 'p1', placeName: 'TEST creek', date: '2026-12-01', notes: 'first', readingLabel: 'Depth', readingValue: '12', readingUnit: 'cm' })];
    render(<FlagLine />); room('Field Log');
    expect(screen.getByText('12 cm')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    const form = within(screen.getByRole('form', { name: 'Change this visit' }));
    fireEvent.change(form.getByLabelText('Value'), { target: { value: '' } });
    fireEvent.click(form.getByRole('button', { name: 'Save changes' }));
    expect(form.getByRole('alert')).toHaveTextContent('needs both');
    fireEvent.change(form.getByLabelText('Value'), { target: { value: '14' } });
    fireEvent.click(form.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(s.update.mock.calls[0][1].data).toMatchObject({ placeId: 'p1', readingValue: '14' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' })); fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(s.remove).toHaveBeenCalledWith('v1'));
  });
});

describe('the other rooms', () => {
  it('kits fill in from the weather here and show plain answers', async () => {
    answers({ 'environment.place-now': NOW, 'desert.heatStressIndex': { heatIndex: 36.4, riskLevel: 'extreme-caution' }, 'geology.rock-units-here': { bedrock: [{ name: 'Austin Glen', lithology: 'shale', ageInterval: 'Ordovician', ageTop: 450, ageBottom: 458 }] } });
    s.places = [creek]; localStorage.setItem('earth-flagline-place', 'p1');
    render(<FlagLine />); room('Kits'); fireEvent.click(screen.getByRole('button', { name: 'Desert' }));
    await waitFor(() => expect(screen.getByLabelText('Temperature, °C')).toHaveValue('10'));
    fireEvent.click(within(screen.getByRole('form', { name: 'Heat index' })).getByRole('button'));
    expect(await screen.findByText('extreme caution')).toBeInTheDocument();
    expect(s.run.mock.calls.at(-1)![0].input).toEqual({ temperatureCelsius: 10, humidityPercent: 60, windSpeedKmh: 16.09344 });
    type('Temperature, °C', 'hot'); fireEvent.click(within(screen.getByRole('form', { name: 'Heat index' })).getByRole('button'));
    expect(screen.getByRole('alert')).toHaveTextContent('needs a number');
    fireEvent.click(screen.getByRole('button', { name: 'Rocks' })); fireEvent.click(within(screen.getByRole('form', { name: 'Rock under this place' })).getByRole('button'));
    expect(await screen.findByText('Austin Glen')).toBeInTheDocument();
  });
  it('typed waves need no place, and a gauge number is checked first', async () => {
    answers({ 'ocean.waveAnalysis': { significantWaveHeight: '2m', seaState: 'moderate' } });
    render(<FlagLine />); room('Kits');
    type('Gauge number', '12'); fireEvent.click(screen.getByRole('button', { name: 'Look it up' }));
    expect(screen.getByRole('alert')).toHaveTextContent('8 to 15 digits');
    fireEvent.click(screen.getByRole('button', { name: 'Sea' }));
    expect(screen.getByRole('button', { name: 'Pick a place first' })).toBeDisabled();
    type('Wave height, m', '2'); type('Time between waves, s', '6');
    fireEvent.click(screen.getByRole('button', { name: 'Work it out' }));
    expect(await screen.findByText('moderate')).toBeInTheDocument();
  });
  it('monitoring lines every place up, and says which has no spot', async () => {
    s.places = [creek, item('p2', { name: 'Alder stand', lat: null, lon: null })];
    render(<FlagLine />); room('Monitoring');
    const row = (await screen.findByText('Overcast', { exact: false })).closest('tr')!;
    expect(within(row).getByText('TEST creek')).toBeInTheDocument();
    expect(screen.getByText('Not on the map')).toBeInTheDocument();
  });
  it('keeps every record the old page held', () => {
    render(<FlagLine />); room('Records');
    for (const [name, shows] of [['Species', 'records: Species'], ['Samples', 'records: Sampling'], ['Trails', 'records: Trails'], ['Waste', 'records: Waste'], ['Permits', 'records: Compliance'], ['Permit and waste checks', 'ComplianceDiversionPanel'], ['Trends', 'FieldMonitoringPanel'], ['Resources', 'records: Resources'], ['Goals', 'records: Goals'], ['Site details', 'records: Sites'], ['Greenhouse gas desk', 'CarbonWorkbenchPanel'], ['Public feeds', 'WatchPanel']]) {
      fireEvent.click(screen.getByRole('button', { name })); expect(screen.getByText(shows)).toBeInTheDocument();
    }
  });
  it('emissions are read from the one list Carbon keeps, and older entries stay in reach', async () => {
    const entry = (status: string) => ({ id: status, status, co2eTonnes: 2 });
    answers({ 'environment.place-now': NOW, 'environment.emissions-log': { entries: [entry('active'), entry('corrected')], total: 2, grossTonnes: 1234.5 } });
    s.oldEmissions = [item('c1', { name: 'Diesel, 2024' })];
    const { unmount } = render(<FlagLine />); room('Records');
    fireEvent.click(screen.getByRole('button', { name: 'Emissions log' }));
    expect(await screen.findByText(/1,234.5 tonnes CO₂e across 1 entry/)).toBeInTheDocument(); // the corrected one no longer counts
    expect(screen.getByRole('link', { name: 'Open Carbon' })).toHaveAttribute('href', '/lenses/carbon');
    expect(screen.getByText(/1 older entry from the log that used to be here, not counted in Carbon/)).toBeInTheDocument();
    expect(screen.getByText('records: Carbon')).toBeInTheDocument();
    unmount();
    answers({ 'environment.place-now': NOW }); s.oldEmissions = [];
    render(<FlagLine />); room('Records'); fireEvent.click(screen.getByRole('button', { name: 'Emissions log' }));
    expect(await screen.findByText(/could not be read just now/)).toBeInTheDocument();
    expect(screen.queryByText(/older/)).toBeNull();
  });
  it('the address opens a room, and a failed load can be tried again', () => {
    window.history.replaceState(null, '', '/lenses/environment?room=records'); s.failed = true;
    render(<FlagLine />);
    expect(screen.getByRole('tab', { name: 'Records' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(s.refetch).toHaveBeenCalled();
  });
});

describe('MapView without WebGL', () => {
  it('deletes a place from the Places list after asking', async () => {
    s.places = [creek];
    render(<FlagLine />); room('Places');
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(s.remove).not.toHaveBeenCalled();
    expect(screen.getByText(/Delete TEST creek\?/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(s.remove).toHaveBeenCalledWith('p1'));
    expect(await screen.findByText('Place deleted.')).toBeInTheDocument();
  });
  it('lists the places instead of crashing', () => {
    render(<MapView markers={[{ lat: 41.65, lng: -73.91, label: 'TEST creek', popup: 'Air & water' }]} />);
    expect(screen.getByTestId('mapview-fallback')).toBeInTheDocument();
    expect(screen.getByText('TEST creek')).toBeInTheDocument();
  });
});
