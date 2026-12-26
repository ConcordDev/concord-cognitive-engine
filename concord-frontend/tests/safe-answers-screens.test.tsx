/**
 * Every screen the 2026-12-25 safety fixes touched, used the way a person uses
 * it: fill it in, press the button, read what comes back. The rules themselves
 * are checked in safe-answers.test.tsx and server/tests/safe-answers.test.js.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';

const runDomain = vi.fn();
const lensRun = vi.fn();
const post = vi.fn(async (..._a: unknown[]) => ({ data: { ok: true, message: { id: 'msg12345678' } } }) as { data: Record<string, unknown> });
vi.mock('@/lib/api/client', () => ({
  api: { get: vi.fn(async () => ({ data: {} })), post: (...a: unknown[]) => post(...a), delete: vi.fn(async () => ({ data: {} })) },
  apiHelpers: { lens: { runDomain: (...a: unknown[]) => runDomain(...a) } },
  lensRun: (...a: unknown[]) => lensRun(...a),
}));
const store: Record<string, Array<Record<string, unknown>>> = {};
const create = vi.fn(async (_v: Record<string, unknown>) => ({}));
const update = vi.fn(async (_id: string, _v: Record<string, unknown>) => ({}));
const remove = vi.fn(async (_id: string) => ({}));
const loadFailed = vi.hoisted(() => ({ on: false }));
vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: (_d: string, type: string) => ({ items: store[type] || [], create, update, remove, isLoading: false, isError: loadFailed.on, error: null, refetch: vi.fn() }),
}));
const mutateAsync = vi.fn(async (_v: Record<string, unknown>) => ({ ok: true, result: { message: 'done' } }) as Record<string, unknown>);
vi.mock('@/lib/hooks/use-lens-artifacts', () => ({ useRunArtifact: () => ({ mutateAsync, isPending: false }) }));
const showToast = vi.fn();
vi.mock('@/components/common/Toasts', () => ({ showToast: (...a: unknown[]) => showToast(...a) }));
vi.mock('@/components/dtu/SaveAsDtuButton', () => ({ SaveAsDtuButton: () => null }));

import { OpsRecordsPanel } from '@/components/aviation/OpsRecordsPanel';
import { DashboardPanel } from '@/components/aviation/DashboardPanel';
import { AirportBrief } from '@/components/aviation/AirportBrief';
import { AviationActionPanel } from '@/components/aviation/AviationActionPanel';
import { ActionResultPanel } from '@/components/aviation/ActionResultPanel';
import { statusBadge, type OpsKind } from '@/components/aviation/aviation-ops';
import { SkyChartWorkbench } from '@/components/astronomy/SkyChartWorkbench';
import { ChemSafetyPanel } from '@/components/chem/ChemSafetyPanel';
import { EarthquakeList } from '@/components/geology/EarthquakeList';
import { MasonStuff } from '@/components/masonry/MasonStuff';
import { ManualJCalc } from '@/components/hvac/ManualJCalc';

const ok = (result: unknown) => ({ data: { ok: true, result } });
const show = (ui: ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
const rec = (id: string, title: string, status: string, data: Record<string, unknown>) => ({ id, title, data, meta: { status, tags: [] }, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-20T00:00:00Z' });
const type = (el: Element, value: string) => fireEvent.change(el, { target: { value } });

const RECORDS: Record<OpsKind, [string, Record<string, unknown>, string]> = {
  flights: ['Flight', { departure: 'KPOU', arrival: 'KALB', date: '2026-12-20', etd: '09:00', eta: '10:00', hobbsStart: 100, hobbsEnd: 101.2, fuelBurn: 9, passengers: 1, aircraft: 'N123' }, 'planned'],
  pilots: ['Pilot', { name: 'My pilots', certificate: 'PPL', certificates: ['PPL'], ratings: ['IFR'], medicalExpiry: '2026-12-30', bfrDate: '2027-06-01', totalHours: 200, picHours: 100 }, 'planned'],
  fleet: ['Aircraft', { tailNumber: 'My fleet', make: 'Cessna', model: '172', hobbs: 1200, tach: 1100, squawks: ['radio'] }, 'airworthy'],
  maintenance: ['WorkOrder', { aircraft: 'N123', category: 'inspection', priority: 'routine', currentHobbs: 100, dueHobbs: 90, description: 'Oil' }, 'inspection'],
  charter: ['Charter', { client: 'Sam', departure: 'KPOU', arrival: 'KALB', passengers: 2, stops: [] }, 'inquiry'],
  wb: ['WeightBalance', { emptyWeight: 1600, emptyArm: 39, fuelWeight: 200, maxGross: 2450 }, 'planned'],
  weather: ['Weather', { stationId: 'My weather', visibility: 1, ceiling: 400, flightCategory: 'VFR', wind: '27010KT', temperature: 4, dewpoint: 3 }, 'VFR'],
};

beforeEach(() => {
  for (const k of Object.keys(store)) delete store[k];
  for (const f of [runDomain, lensRun, create, update, remove, mutateAsync, showToast, post]) f.mockClear();
  runDomain.mockReset(); lensRun.mockReset();
  localStorage.clear();
});

describe('aviation records', () => {
  it.each(Object.keys(RECORDS) as OpsKind[])('%s: opens, edits, saves and deletes a record', async (kind) => {
    const [t, data, status] = RECORDS[kind];
    store[t] = [rec('r1', `My ${kind}`, status, data)];
    const { container } = show(<OpsRecordsPanel kind={kind} />);
    fireEvent.click(screen.getByText(`My ${kind}`));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getAllByDisplayValue(`My ${kind}`).length).toBeGreaterThan(0);
    fireEvent.click(within(dialog).getByRole('button', { name: /save|update/i }));
    await waitFor(() => expect(update).toHaveBeenCalled());
    const [id, sent] = update.mock.calls[0] as [string, { data: Record<string, unknown>; meta: { status: string } }];
    expect(id).toBe('r1');
    if (kind === 'weather') {
      expect(sent.meta.status).toBe('LIFR');
      expect(sent.data.flightCategory).toBe('LIFR');
    } else if (status !== 'planned') expect(sent.meta.status).toBe(status);
    expect(container).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(screen.getByText(`My ${kind}`));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /delete/i }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith('r1'));
  });

  it('a new weather record with nothing filled in is saved as unknown', async () => {
    show(<OpsRecordsPanel kind="weather" />);
    fireEvent.click(screen.getAllByRole('button', { name: /new/i })[0]);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /create|save/i }));
    await waitFor(() => expect(create).toHaveBeenCalled());
    expect((create.mock.calls[0][0] as { meta: { status: string } }).meta.status).toBe('UNK');
  });

  it('every box in every form passes on what was typed', async () => {
    for (const kind of Object.keys(RECORDS) as OpsKind[]) {
      const [t, data, status] = RECORDS[kind];
      store[t] = [rec('r1', `My ${kind}`, status, data)];
      const view = show(<OpsRecordsPanel kind={kind} />);
      fireEvent.click(screen.getByText(`My ${kind}`));
      const dialog = await screen.findByRole('dialog');
      for (const el of Array.from(dialog.querySelectorAll('input[type="number"]')) as HTMLInputElement[]) {
        type(el, '7');
        if (!el.readOnly && !el.disabled) expect(el.value).toBe('7');
      }
      for (const el of Array.from(dialog.querySelectorAll('textarea')) as HTMLTextAreaElement[]) {
        type(el, 'note');
        expect(el.value).toBe('note');
      }
      for (const el of Array.from(dialog.querySelectorAll('input[type="date"]')) as HTMLInputElement[]) {
        type(el, '2027-01-02');
        expect(el.value).toBe('2027-01-02');
      }
      for (const el of Array.from(dialog.querySelectorAll('select')) as HTMLSelectElement[]) {
        const last = el.options[el.options.length - 1].value;
        type(el, last);
        expect(el.value).toBe(last);
      }
      view.unmount();
    }
  });

  it('an empty hangar asks what you are flying, and each step goes to its view', () => {
    const onNavigate = vi.fn();
    show(<DashboardPanel onNavigate={onNavigate} />);
    expect(screen.getByTestId('aviation-empty-hangar')).toHaveTextContent('What are you flying?');
    expect(screen.queryByText('Charter Revenue')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Add an aircraft/ }));
    fireEvent.click(screen.getByRole('button', { name: /Add yourself as a pilot/ }));
    fireEvent.click(screen.getByRole('button', { name: /Check the weather/ }));
    expect(onNavigate.mock.calls.map((c) => c[0])).toEqual(['fleet', 'pilots', 'weather']);
  });

  it('records that failed to load are not called an empty hangar', () => {
    loadFailed.on = true;
    try {
      show(<DashboardPanel onNavigate={vi.fn()} />);
      expect(screen.queryByTestId('aviation-empty-hangar')).toBeNull();
    } finally { loadFailed.on = false; }
  });

  it('the dashboard shows the worked-out category, not the saved one', () => {
    for (const [t, d, s] of Object.values(RECORDS)) store[t] = [rec(`${t}1`, `My ${t}`, s, d)];
    show(<DashboardPanel onNavigate={vi.fn()} />);
    expect(screen.getAllByText('LIFR').length).toBeGreaterThan(0);
    expect(screen.queryByText('VFR')).toBeNull();
  });

  it('a check result shows the category and says it is not a briefing', () => {
    const onClose = vi.fn();
    render(<ActionResultPanel onClose={onClose} result={{ flightCategory: 'UNK', windComponents: null, notice: 'Not an official weather briefing.' }} />);
    expect(screen.getByText('Not an official weather briefing.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalled();
    for (const [result, words] of [
      [{ limits: { day: { limit: 8, actual: 9, exceeded: true } }, compliant: false, crewMember: 'Sam' }, /LIMIT EXCEEDED/],
      [{ alerts: [{ name: 'Annual', category: 'inspection', priority: 'high', reasons: ['12 days late'] }], allClear: false, overdueCount: 1 }, /12 days late/],
      [{ checks: [{ type: 'Medical', current: false, daysRemaining: 3 }], allCurrent: false, crewMember: 'Sam' }, /3d left/],
      [{ items: [{ type: 'Oil', overdue: true }], overdueCount: 1, aircraft: 'N123' }, /OVERDUE/],
    ] as const) {
      const v = render(<ActionResultPanel onClose={onClose} result={result as unknown as Record<string, unknown>} />);
      expect(v.getAllByText(words).length).toBeGreaterThan(0);
      v.unmount();
    }
    expect(statusBadge('LIFR')).toContain('purple');
    expect(statusBadge('UNK')).toContain('gray');
  });
});

const KSFO = { ident: 'KSFO', name: 'San Francisco Intl', city: 'San Francisco', lat: 37.6, lng: -122.4, elev_ft: 13, runways: [{ id: '10L', length: 11870, surface: 'ASPH' }], frequencies: { tower: '120.5', ground: '121.8', atis: '118.85', approach: '', awos: '' }, fuel: ['100LL'] };
const FOG = 'KSFO 221456Z 00000KT 1/4SM FG VV002 12/12 A3001';

describe('live airport weather', () => {
  const feed = async (_d: string, action: string) => {
    if (action === 'airport-lookup') return ok({ airport: KSFO });
    if (action === 'weather-metar') return ok({ count: 1, reports: [{ icaoId: 'KSFO', rawText: FOG, reportTime: '2026-12-22T14:56:00Z', flightCategory: 'LIFR', visibilityMi: 0.25, clouds: [] }] });
    if (action === 'weather-taf') return ok({ forecasts: [{ icaoId: 'KSFO', rawText: 'TAF KSFO 221130Z' }], count: 1 });
    if (action.startsWith('perf-')) return ok({ groundRoll_ft: 900, over50ft_ft: 1700, inputs: {}, notes: '' });
    return ok({});
  };
  it('fog with a quarter mile reads LIFR on the airport page', async () => {
    runDomain.mockImplementation(feed);
    const { container } = show(<AirportBrief />);
    type(container.querySelector('input') as Element, 'ksfo');
    fireEvent.submit(container.querySelector('form') as HTMLFormElement);
    expect(await screen.findByText('San Francisco Intl')).toBeInTheDocument();
    expect((await screen.findAllByText(/LIFR/)).length).toBeGreaterThan(0);
    expect(screen.getByText('TAF KSFO 221130Z')).toBeInTheDocument();
    expect(screen.queryByText(/"reports"/)).toBeNull();
    expect(screen.getAllByText(/Not an official weather briefing/).length).toBeGreaterThan(0);
  });
  it('the flight bench looks up weather and says it is not a briefing', async () => {
    runDomain.mockImplementation(feed);
    lensRun.mockResolvedValue(ok({ dtu: { id: 'dtu_123456789' }, id: 'dtu_123456789' }));
    show(<AviationActionPanel />);
    fireEvent.click(screen.getByRole('button', { name: /^METAR/ }));
    expect(await screen.findByText(/METAR ids required/)).toBeInTheDocument();
    type(screen.getByPlaceholderText('METAR ids csv'), 'KSFO');
    fireEvent.click(screen.getByRole('button', { name: /^METAR/ }));
    expect(await screen.findByText(/KSFO · LIFR/)).toBeInTheDocument();
    expect(screen.getAllByText(/Not an official weather briefing/).length).toBeGreaterThan(0);
    type(screen.getByPlaceholderText('ICAO (KSFO)'), 'ksfo');
    fireEvent.click(screen.getByRole('button', { name: /^Airport/ }));
    expect(await screen.findByText(/San Francisco Intl — elev 13 ft/)).toBeInTheDocument();
    for (const p of ['Press alt ft', 'OAT °C', 'Weight lb', 'Headwind kt', 'Slope %']) type(screen.getByPlaceholderText(p), '10');
    for (const [name, action] of [[/^Takeoff/, 'perf-takeoff'], [/^Landing/, 'perf-landing']] as const) {
      await waitFor(() => expect(screen.getByRole('button', { name })).toBeEnabled());
      fireEvent.click(screen.getByRole('button', { name }));
      await waitFor(() => expect(runDomain.mock.calls.some((c) => c[1] === action)).toBe(true));
      expect(await screen.findByText('Ground roll 900 ft.')).toBeInTheDocument();
    }
    // What gets sent to crew carries the weather and the same caution.
    type(screen.getByPlaceholderText('DM recipient'), 'sam');
    await waitFor(() => expect(screen.getByRole('button', { name: /^DM/ })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: /^DM/ }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    const [path, msg] = post.mock.calls[0] as unknown as [string, { toUserId: string; content: string }];
    expect(path).toBe('/api/social/dm');
    expect(msg.toUserId).toBe('sam');
    expect(msg.content).toContain('LIFR');
    expect(msg.content).toMatch(/Not an official weather briefing/);
  });
});

describe('telescope pointing', () => {
  const setup = async () => {
    lensRun.mockImplementation(async (_d: string, a: string) => {
      if (a === 'goto-mount-get') return ok({ mount: { name: 'Mount', protocol: 'indi', host: 'h', port: 7624 } });
      if (a === 'goto-queue') return ok({ queue: [{ id: 'g1', targetName: 'Venus', ra: 1, dec: 2, altAz: null, protocol: 'indi', status: 'queued', belowHorizon: false, createdAt: '' }, { id: 'g2', targetName: 'Old', ra: 1, dec: 2, altAz: null, protocol: 'indi', status: 'completed', belowHorizon: true, createdAt: '' }] });
      if (a === 'goto-command' || a === 'goto-command-update') return { data: { ok: false, error: 'too_close_to_sun', message: 'Mercury is 4° from the Sun, so the telescope was not moved.' } };
      if (a === 'whats-up') return ok({ when: '', darkSky: true, twilight: false, sunAltitude: -30, objects: [{ name: 'Mars', kind: 'planet', magnitude: 1, constellation: 'Leo', altitude: 40, azimuth: 180 }], count: 1, best: null });
      return { data: { ok: false, error: 'offline' } };
    });
    show(<SkyChartWorkbench />);
    type(screen.getByPlaceholderText('40.7128'), '40.7');
    type(screen.getByPlaceholderText('-74.0060'), '-74');
    fireEvent.click(screen.getByRole('button', { name: /Set location/ }));
  };
  it('shows why a target near the Sun was refused, and sends where you are', async () => {
    await setup();
    fireEvent.click(screen.getByRole('button', { name: /GoTo Mount/ }));
    fireEvent.click(await screen.findByRole('button', { name: /^Slew$/ }));
    expect(await screen.findByText('Target name is required.')).toBeInTheDocument();
    type(screen.getByPlaceholderText('Target name'), 'Mercury');
    type(screen.getByPlaceholderText('RA °'), '270');
    type(screen.getByPlaceholderText('Dec °'), '-23');
    fireEvent.click(screen.getByRole('button', { name: /^Slew$/ }));
    expect(await screen.findByText(/4° from the Sun, so the telescope was not moved/)).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'slew' }));
    await waitFor(() => {
      const c = lensRun.mock.calls.find((x) => x[1] === 'goto-command-update');
      expect(c?.[2]).toMatchObject({ id: 'g1', status: 'slewing', latitude: 40.7, longitude: -74 });
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Clear finished' }));
    await waitFor(() => expect(lensRun.mock.calls.some((x) => x[1] === 'goto-clear')).toBe(true));
    fireEvent.click(await screen.findByRole('button', { name: 'Save mount' }));
    await waitFor(() => expect(lensRun.mock.calls.some((x) => x[1] === 'goto-mount-set')).toBe(true));
  });
  it('the other tabs show what came back, or say it is unavailable', async () => {
    await setup();
    fireEvent.click(screen.getByRole('button', { name: /What's Up/ }));
    expect(await screen.findByText('Mars')).toBeInTheDocument();
    for (const tab of [/Sky Chart/, /Constellations/, /Ephemeris/, /Conditions/]) {
      fireEvent.click(screen.getByRole('button', { name: tab }));
      expect(await screen.findByText(/offline/)).toBeInTheDocument();
    }
    fireEvent.click(screen.getByRole('button', { name: 'Clear observer location' }));
    expect(await screen.findByText(/Set your observer location above/)).toBeInTheDocument();
  });
});

describe('chemistry', () => {
  it('bleach and ammonia: never mix, and who to call', async () => {
    runDomain.mockImplementation(async (_d: string, a: string) => (a === 'check-interactions'
      ? ok({ compounds: ['bleach', 'ammonia'], interactions: [{ between: ['bleach', 'ammonia'], severity: 'high', issue: 'Toxic gas' }], severity: 'high', summary: 'Do not mix.' })
      : { data: { ok: false, error: 'not found' } }));
    show(<ChemSafetyPanel />);
    fireEvent.click(screen.getByRole('button', { name: /Look up/ }));
    expect(await screen.findByText(/Compound name required/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Interaction Check/ }));
    type(screen.getByPlaceholderText(/bleach/), 'bleach');
    type(screen.getByPlaceholderText(/ammonia/), 'ammonia');
    const check = screen.getAllByRole('button', { name: /check/i }).at(-1) as HTMLElement;
    fireEvent.click(check);
    expect(await screen.findByText(/Poison Control/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Element Lookup/ }));
    type(screen.getByPlaceholderText(/Symbol or name/), 'zz');
    fireEvent.keyDown(screen.getByPlaceholderText(/Symbol or name/), { key: 'Enter' });
    expect(await screen.findByText('not found')).toBeInTheDocument();
  });
});

describe('quakes, walls and load estimates', () => {
  it('lists quakes, colours them by size, and reports a dead feed as an error', async () => {
    const q = (id: string, magnitude: number) => ({ id, magnitude, place: `Place ${id}`, time: 1766600000000, tsunami: id === 'a', depthKm: 5, latitude: 0, longitude: 0, alert: id === 'a' ? 'red' : null, url: 'https://earthquake.usgs.gov' });
    runDomain.mockResolvedValueOnce(ok({ events: [q('a', 7.2), q('b', 5.6), q('c', 4.1), q('d', 2.6), q('e', 1)] }));
    show(<EarthquakeList />);
    expect(await screen.findByText('Place a')).toBeInTheDocument();
    expect(screen.getAllByText(/This is not a warning/)).toHaveLength(1);
    runDomain.mockResolvedValueOnce({ data: { ok: false, error: 'USGS is not answering' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    expect(await screen.findByText('USGS is not answering')).toBeInTheDocument();
    expect(screen.queryByText('Place a')).toBeNull();
  });
  it('the wall check says what it does not cover', async () => {
    runDomain.mockImplementation(async (_d: string, a: string) => (a === 'wallStrength'
      ? ok({ heightFeet: 8, thicknessInches: 8, slendernessRatio: 12, maxAllowedRatio: 25, passesSlenderness: true, recommendation: 'Passes this height-to-thickness check', limits: 'Height-to-thickness only.' })
      : ok({ materialCost: 10, type: 'N', items: [] })));
    show(<MasonStuff />);
    const [height, thickness] = screen.getAllByPlaceholderText('e.g. 8');
    type(height, '8'); type(thickness, '8');
    const wall = (height.closest('label') as HTMLElement).parentElement as HTMLElement;
    fireEvent.click(within(wall).getByRole('button'));
    expect(await screen.findByText('Height-to-thickness only.')).toBeInTheDocument();
    expect(runDomain).toHaveBeenCalledWith('masonry', 'wallStrength', { input: { artifact: { data: expect.objectContaining({ heightFeet: 8, thicknessInches: 8 }) } } });
    type(screen.getByPlaceholderText('e.g. 200'), '200');
    fireEvent.click(within((screen.getByPlaceholderText('e.g. 200').closest('label') as HTMLElement).parentElement as HTMLElement).getByRole('button'));
    await waitFor(() => expect(runDomain).toHaveBeenCalledWith('masonry', 'materialEstimate', expect.anything()));
    fireEvent.click(screen.getByRole('button', { name: 'Show recipe' }));
    await waitFor(() => expect(runDomain).toHaveBeenCalledWith('masonry', 'mortarMix', expect.anything()));
    type(screen.getAllByPlaceholderText('Foundation pour')[0], 'Front steps');
    fireEvent.click(screen.getByRole('button', { name: 'Cost out' }));
    await waitFor(() => {
      const c = runDomain.mock.calls.find((x) => x[1] === 'jobCosting');
      expect(JSON.stringify(c?.[2])).toContain('Front steps');
    });
  });
  it('the load estimate is a rough range, never a system to buy', async () => {
    lensRun.mockImplementation(async (_d: string, a: string) => (a === 'load-list' ? ok({ loads: [] })
      : ok({ squareFootage: 1800, coolingBTU: 33750, heatingBTU: 58500, tonnageRecommended: '2.8 ton', equipmentSize: 'about 2.5 ton', recommendation: 'Heating matters most here.', loadId: 'load_1' })));
    runDomain.mockResolvedValue(ok({ monthlyBill: 180, annualCost: 2160, savingsOpportunities: ['Seal ducts'], recommendation: 'Good' }));
    show(<ManualJCalc />);
    const box = screen.getAllByPlaceholderText('e.g. 1800')[0];
    type(box, '1800');
    const form = (box.closest('label') as HTMLElement).parentElement as HTMLElement;
    fireEvent.click(within(form).getAllByRole('button')[0]);
    expect(await screen.findByText(/about 2\.5 ton/)).toBeInTheDocument();
    expect(screen.queryByText(/ton system/)).toBeNull();
    type(screen.getByPlaceholderText('e.g. 180'), '180');
    type(screen.getAllByPlaceholderText('e.g. 1800')[1], '1800');
    fireEvent.click(within((screen.getByPlaceholderText('e.g. 180').closest('label') as HTMLElement).parentElement as HTMLElement).getByRole('button'));
    expect(await screen.findByText(/Seal ducts/)).toBeInTheDocument();
  });
});
