/**
 * Carbon, The Ice Core. What must stay true:
 *  - a preview is never shown as a record; a bubble appears only after the server saved it
 *  - bubble area is to scale, dates decide height, and no two bubbles overlap
 *  - the total is gross; credits sit apart; nothing is called "net" or "verified"
 *  - a corrected record stays visible and is not counted
 *  - factors show the source and edition they were stored with
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import React from 'react';

type Row = Record<string, unknown>;
type Call = { domain: string; name: string; input: Row };
const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({ api: { get: vi.fn(), post: vi.fn(), delete: vi.fn() }, lensRun: (c: unknown) => lensRunMock(c) }));

import IceCore from '@/components/carbon/IceCore';
import { csv, readCsv, sheetToRows, type Factor } from '@/components/carbon/ice/data';
import { pack, scaleFor, yearFraction } from '@/components/carbon/ice/pack';
import { KeyboardProvider } from '@/lib/keyboard';
import { LENS_MANIFESTS } from '@/lib/lenses/manifest';

const YEAR = String(new Date().getFullYear()), LAST = String(Number(YEAR) - 1);
const FACTORS: Factor[] = [
  { key: 'electricity_kwh_us_avg', group: 'electricity', co2e: 0.34967, unit: 'kWh', scope: 2, label: 'Electricity, US average', source: 'EPA eGRID2023, US total', edition: 'EPA eGRID2023 rev2' },
  { key: 'electricity_kwh_nycw', group: 'electricity', co2e: 0.3927, unit: 'kWh', scope: 2, label: 'Electricity, New York City', source: 'EPA eGRID2023, NYCW', edition: 'EPA eGRID2023 rev2' },
  { key: 'diesel_gallon', group: 'fuel', co2e: 10.21, unit: 'gallon', scope: 1, label: 'Diesel fuel', source: 'EPA GHG EFH 2024 Table 2', edition: 'EPA GHG Emission Factors Hub 2024' },
  { key: 'own_paper', own: true, co2e: 2.5, unit: 'ream', scope: 3, label: 'Paper', source: 'Data sheet', edition: '2026' },
];
const activity = (over: Row = {}): Row => ({
  id: 'act_1', factorKey: 'diesel_gallon', label: 'TEST van diesel', amount: 100, unit: 'gallon', scope: 1, co2eTonnes: 1.02, date: `${YEAR}-01-01`,
  evidenceSource: 'Meter', status: 'active', reviewStatus: 'not_reviewed', loggedAt: `${YEAR}-01-15T12:00:00Z`,
  factor: { co2ePerUnit: 10.21, unit: 'gallon', source: 'EPA GHG EFH 2024 Table 2', edition: 'EPA GHG Emission Factors Hub 2024' }, ...over,
});
const scope2 = { locationTonnes: 0, marketTonnes: 0, electricityKwh: 0, coveredKwh: 0, unusedRecMwh: 0, note: 'Both Scope 2 totals are the same.' };

let saved: Row[] = [], extra: Record<string, (input: Row) => unknown> = {}, calls: Call[] = [];
const sent = (name: string) => calls.filter((c) => c.name === name).map((c) => c.input);
function backend(initial: Row[] = [], over: typeof extra = {}) {
  saved = [...initial]; extra = over; calls = [];
  lensRunMock.mockReset();
  lensRunMock.mockImplementation(async (c: Call) => {
    calls.push(c);
    const input = c.input ?? {}, ok = (result: unknown) => ({ data: { ok: true, result, error: null } });
    if (extra[c.name]) { const r = extra[c.name](input); return r instanceof Error ? { data: { ok: false, result: null, error: r.message } } : ok(r); }
    switch (c.name) {
      case 'emission-factors-list': return ok({ factors: FACTORS, provenance: 'EPA tables stored with Concord.', links: { hub: 'https://www.epa.gov/hub', grid: 'https://www.epa.gov/egrid' } });
      case 'activities-list': return ok({ activities: [...saved].reverse() });
      case 'dashboard-summary': return ok({ currentYear: YEAR, yoyPct: null, yoyPeriod: null });
      case 'offsets-list': return ok({ offsets: [] });
      case 'recs-list': return ok({ recs: [] });
      case 'targets-list': return ok({ targets: [] });
      case 'projects-list': return ok({ projects: [] });
      case 'suppliers-list': return ok({ suppliers: [] });
      case 'audit-trail': return ok({ events: [] });
      case 'factor-updates': return ok({ rows: [] });
      case 'inventory-saved': return ok({ reports: [] });
      case 'activities-log': {
        const f = FACTORS.find((x) => x.key === input.factorKey)!, n = input.amount as number;
        const a = activity({ id: `act_${saved.length + 1}`, label: input.label || f.label, factorKey: f.key, scope: f.scope, unit: f.unit, amount: n, co2eTonnes: Math.round(n * f.co2e) / 1000, date: input.date ?? input.periodEnd });
        saved.push(a); return ok({ activity: a, activities: [a] });
      }
      default: return { data: { ok: false, result: null, error: `unexpected ${c.name}` } };
    }
  });
}
const open = async (room?: string) => { render(<KeyboardProvider><IceCore /></KeyboardProvider>); await screen.findByRole('heading', { name: 'Add a record' }); if (room) fireEvent.click(screen.getByRole('tab', { name: room })); };
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const radius = (el: Element) => Number(el.getAttribute('data-r'));

let files: { name: string; text: Promise<string> }[] = [];
beforeEach(() => {
  backend(); localStorage.clear(); files = [];
  let blob: Blob | null = null;
  URL.createObjectURL = vi.fn((b: Blob) => { blob = b; return 'blob:x'; }) as never; URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { const b = blob!; files.push({ name: this.download, text: new Promise((res) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.readAsText(b); }) }); });
});

describe('the sheet and the core, worked out', () => {
  it('reads quoted, tabbed and semicolon files, and writes cells a spreadsheet cannot run', () => {
    expect(readCsv('\uFEFFa,b\r\n"x, ""y""\nz",2\n\n')).toEqual([['a', 'b'], ['x, "y"\nz', '2']]);
    expect(readCsv('a;b\n1;2')).toEqual([['a', 'b'], ['1', '2']]);
    expect(csv([['=1+1', -4, 'a"b']])).toBe('"\'=1+1","-4","a""b"');
  });
  it('takes a factor by name or key, and US dates', () => {
    expect(sheetToRows('Factor,Amount,Date,Site\nDiesel fuel,"1,200",4/2/2026,Yard', FACTORS)).toEqual([{ factorKey: 'diesel_gallon', amount: 1200, date: '2026-04-02', facility: 'Yard' }]);
    expect(() => sheetToRows('a,b\n1,2', FACTORS)).toThrow(/column names/);
  });
  it('packs a year of bubbles without overlap, area in step with tonnes, later dates higher', () => {
    const dots = Array.from({ length: 40 }, (_, i) => ({ id: `d${i}`, date: `2026-${String((i % 12) + 1).padStart(2, '0')}-10`, t: 1 + (i % 7) * 3 }));
    const k = scaleFor([{ dots, h: 420 }], 320), out = pack(dots, 320, 420, k);
    for (const a of out) for (const b of out) if (a.id < b.id) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(a.r + b.r);
    for (const a of out) expect(a.r / Math.sqrt(a.t)).toBeCloseTo(k, 6);
    const [early, late] = ['2026-01-05', '2026-12-20'].map((date) => pack([{ id: 'x', date, t: 1 }], 320, 420, 10)[0].y);
    expect(late).toBeLessThan(early);
    expect(yearFraction('2026-01-01')).toBe(0);
    expect(scaleFor([], 300)).toBe(0);
  });
});

describe('inventory', () => {
  it('is a real workspace, and starts with the gross line and one next step', async () => {
    expect(LENS_MANIFESTS.find((x: { domain: string }) => x.domain === 'carbon')?.dataTier).toBe('REAL_WORKSPACE');
    await open();
    expect(screen.getByText('Gross emissions. Credits are reported separately and never subtracted.')).toBeTruthy();
    expect(screen.getByText('Start with one electricity bill')).toBeTruthy();
    expect(screen.queryByText(/net emissions|\bverified\b/i)).toBeNull();
  });
  it('shows a factor with the source and edition it was stored with', async () => {
    await open(); press('Fuel');
    expect(screen.getByText(/10\.21 kg CO₂e per gallon.*EPA GHG EFH 2024 Table 2.*EPA GHG Emission Factors Hub 2024/)).toBeTruthy();
    expect(screen.queryByText(/retrieved/i)).toBeNull();
  });
  it('keeps a preview out of the records and the core until the server has saved it', async () => {
    await open(); press('Fuel'); type(/How much/, '420');
    expect(screen.getByText('Not saved yet')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Diesel fuel, 4\.29 t/ })).toBeNull();
    press(`Freeze into ${YEAR}`);
    expect(await screen.findByRole('button', { name: /Diesel fuel, 4\.29 t/ })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('4.29 t CO₂e');
    expect(sent('activities-log')[0]).toMatchObject({ factorKey: 'diesel_gallon', amount: 420, evidenceSource: 'Invoice' });
  });
  it('says so, and adds nothing, when the server refuses', async () => {
    backend([], { 'activities-log': () => new Error('amount is too large') });
    await open(); type(/How much/, '5'); press(`Freeze into ${YEAR}`);
    expect((await screen.findByRole('alert')).textContent).toContain('Amount is too large');
    expect(screen.getByText('Start with one electricity bill')).toBeTruthy();
    expect((screen.getByLabelText(/How much/) as HTMLInputElement).value).toBe('5');
  });
  it('finds the grid from a ZIP and asks when two serve it', async () => {
    let two = false;
    backend([], { 'grid-by-zip': () => ({ grids: two ? FACTORS.slice(0, 2) : [FACTORS[1]], needsChoice: two }) });
    await open(); type(/ZIP/, '10001'); press('Find grid');
    expect(await screen.findByText('Set to Electricity, New York City.')).toBeTruthy();
    expect((screen.getByLabelText('Which grid') as HTMLSelectElement).value).toBe('electricity_kwh_nycw');
    two = true; press('Find grid');
    expect(await screen.findByText(/More than one grid serves that ZIP/)).toBeTruthy();
  });
  it('takes a Finance bill, with its date and reference', async () => {
    backend([], { 'carbon-bills-to-log': () => ({ bills: [{ ref: 'fin_9', name: 'Fuel card', date: `${LAST}-11-02`, usd: 88, suggestedFactorKey: 'diesel_gallon', unit: 'gallon' }] }) });
    await open(); press(/Take a bill from Finance/); fireEvent.click(await screen.findByRole('button', { name: /Fuel card/ }));
    type(/How much/, '20'); press(`Freeze into ${LAST}`);
    await waitFor(() => expect(sent('activities-log')[0]).toMatchObject({ sourceRef: 'fin_9', date: `${LAST}-11-02`, label: 'Fuel card' }));
  });
  it('puts a monthly reminder on the Calendar', async () => {
    backend([], { 'carbon-bill-reminder': () => ({}) });
    await open(); press('Remind me every month'); press('Add to Calendar');
    await waitFor(() => expect(sent('carbon-bill-reminder')[0]).toMatchObject({ what: 'energy bills' }));
  });
  it('updates older factors only when asked', async () => {
    backend([activity()], { 'factor-updates': () => ({ rows: [{ id: 'act_1', date: `${YEAR}-01-01`, label: 'x', amount: 100, unit: 'gallon', wasFactor: 10.21, nowFactor: 10.24, wasTonnes: 1.02, nowTonnes: 1.024, edition: '2025' }] }), 'factor-updates-apply': () => ({ updated: 1, failed: [] }) });
    await open(); expect(screen.getByText(/uses? an older factor/)).toBeTruthy(); expect(sent('factor-updates-apply')).toHaveLength(0);
    press(/^Update (it|them)$/); await waitFor(() => expect(sent('factor-updates-apply')).toHaveLength(1));
  });
  it('draws four times the tonnes at twice the width', async () => {
    backend([activity({ id: 'a', label: 'TEST small', co2eTonnes: 1 }), activity({ id: 'b', label: 'TEST big', co2eTonnes: 4, date: `${YEAR}-01-02` })]);
    await open();
    const [small, big] = [/TEST small, 1 t/, /TEST big, 4 t/].map((name) => screen.getAllByRole('button', { name }).find((b) => b.hasAttribute('data-r'))!);
    expect(radius(big) / radius(small)).toBeCloseTo(2, 5);
  });
  it('keeps a corrected original in the core and out of the total, and corrects from the card', async () => {
    backend([activity({ id: 'o', label: 'TEST original', status: 'corrected', correctedById: 'f' }), activity({ id: 'f', label: 'TEST original', amount: 40, co2eTonnes: 0.41, supersedesId: 'o' })], { 'activities-correct': () => ({ correction: activity({ id: 'f' }), activity: activity({ id: 'f' }) }) });
    await open();
    expect(screen.getByRole('button', { name: /corrected, original kept/i })).toBeTruthy();
    expect(screen.getByLabelText(`${YEAR} total`).textContent).toContain('0.41');
    fireEvent.click(screen.getAllByRole('button', { name: /TEST original, 0\.41 t/ })[0]);
    press('Correct'); type(/Right amount/, '30'); type(/What was wrong/, 'Misread'); press('Save correction');
    await waitFor(() => expect(sent('activities-correct')[0]).toMatchObject({ id: 'f', amount: 30, reason: 'Misread' }));
  });
  it('can be tried again when it cannot load', async () => {
    let down = true;
    backend([], { 'targets-list': () => (down ? new Error('handler_error') : { targets: [] }) });
    render(<KeyboardProvider><IceCore /></KeyboardProvider>);
    expect((await screen.findByRole('alert')).textContent).toContain('Concord did not answer');
    down = false; press('Try again');
    expect(await screen.findByRole('heading', { name: 'Add a record' })).toBeTruthy();
  });
});

describe('the other rooms', () => {
  it('records: filters, opens the working, voids with a reason, and saves a CSV', async () => {
    backend([activity(), activity({ id: 'p', label: 'TEST power', scope: 2, date: `${YEAR}-01-01`, co2eTonnes: 3 }), activity({ id: 'old', label: 'TEST old', date: `${LAST}-05-01` })], { 'activities-delete': () => ({}) });
    await open('Records');
    expect(screen.queryByText('TEST old')).toBeNull(); fireEvent.click(screen.getByLabelText('Every year')); expect(screen.getByText('TEST old')).toBeTruthy();
    type('Search records', 'power'); expect(screen.queryByText('TEST van diesel')).toBeNull();
    press('Save as CSV'); expect(await files[0].text).toContain('"TEST power"');
    press('TEST power'); press('Void'); type(/Why void it/, 'Twice'); press('Void this record');
    await waitFor(() => expect(sent('activities-delete')[0]).toMatchObject({ id: 'p', reason: 'Twice' }));
    type('Search records', 'zzz'); expect(screen.getByText(/Nothing matches/)).toBeTruthy();
  });
  it('records: imports a file and says which rows were refused, and why', async () => {
    backend([], { 'activities-import': () => ({ importedCount: 1, totalTonnesImported: 0.5, errors: [{ row: 2, error: 'amount must be > 0' }] }) });
    await open('Records'); press('Get the template'); expect(await files[0].text).toContain('"period start"');
    type(/paste the rows/, 'a,b\n1,2'); expect(screen.getByText(/needs column names/)).toBeTruthy();
    const file = new File(['factor,amount,date\nDiesel fuel,50,2026-01-01\ndiesel_gallon,0,2026-01-01'], 'bills.csv');
    Object.defineProperty(file, 'text', { value: async () => 'factor,amount,date\nDiesel fuel,50,2026-01-01\ndiesel_gallon,0,2026-01-01' });
    fireEvent.change(screen.getByLabelText('Spreadsheet file'), { target: { files: [file] } });
    fireEvent.click(await screen.findByRole('button', { name: 'Import 2 rows' }));
    expect(await screen.findByText('Row 3: amount must be > 0')).toBeTruthy();
    expect(sent('activities-import')[0]).toMatchObject({ batchLabel: 'bills.csv', allowDuplicates: false });
  });
  it('suppliers: adds, marks contacted, and keeps their figure apart from the total', async () => {
    const list: Row[] = [{ id: 's1', name: 'Acme', email: 'a@x.test', spendUsd: 10, invitationStatus: 'not_invited' }];
    backend([], { 'suppliers-list': () => ({ suppliers: list }), 'suppliers-add': () => ({}), 'suppliers-invite': () => ({}), 'suppliers-record-disclosure': () => ({}) });
    await open('Suppliers'); press('Mark as contacted');
    expect(await screen.findByText(/Concord sent nothing/)).toBeTruthy();
    press('Add their figure'); type('Tonnes CO₂e', '120'); press('Save figure');
    await waitFor(() => expect(sent('suppliers-record-disclosure')[0]).toEqual({ id: 's1', co2eTonnes: 120, year: LAST }));
    type('Name', 'Beta'); type('Email', 'b@x.test'); await waitFor(() => expect((screen.getByRole('button', { name: 'Add supplier' }) as HTMLButtonElement).disabled).toBe(false)); press('Add supplier');
    await waitFor(() => expect(sent('suppliers-add')[0]).toMatchObject({ name: 'Beta' }));
    const file = new File([''], 's.csv'); Object.defineProperty(file, 'text', { value: async () => 'name,email,spend\nAcme,a@x.test,5\nGamma,g@x.test,"$1,000"' });
    await screen.findByText('Beta added.'); fireEvent.change(screen.getByLabelText('Import CSV'), { target: { files: [file] } });
    await waitFor(() => expect(sent('suppliers-add')[1]).toEqual({ name: 'Gamma', email: 'g@x.test', spendUsd: 1000 }));
    expect((await screen.findByText(/1 added/)).textContent).toContain('1 skipped');
  });
  it('factors: searches, adds one with its source, removes only your own', async () => {
    backend([], { 'custom-factors-add': () => ({}), 'custom-factors-remove': () => ({}) });
    await open('Factors'); expect(screen.getAllByRole('button', { name: 'Remove' })).toHaveLength(1);
    press('Remove'); await waitFor(() => expect(sent('custom-factors-remove')[0]).toEqual({ key: 'own_paper' }));
    type('Search factors', 'nycw'); expect(screen.getByText('1 of 4')).toBeTruthy();
    type('What it measures', 'Ink'); type('kg CO₂e', '3'); type('Per unit', 'litre'); type('Where it comes from', 'Sheet'); await screen.findByText(/Paper removed/); press('Add factor');
    await waitFor(() => expect(sent('custom-factors-add')[0]).toMatchObject({ label: 'Ink', co2e: 3, scope: 3, source: 'Sheet' }));
  });
  it('targets: previews from the records, sets, and judges only like for like', async () => {
    let targets: Row[] = [], fair = false;
    const t = { id: 't1', name: 'Half', baseYear: Number(LAST), targetYear: Number(LAST) + 5, baseCo2eTonnes: 10, reductionPct: 50, scopes: [1, 2, 3], status: 'active' };
    backend([activity({ date: `${LAST}-03-01`, co2eTonnes: 10 })], {
      'targets-list': () => ({ targets }), 'targets-create': () => { targets = [t]; return { target: t }; }, 'projects-create': () => ({}),
      'projects-list': () => ({ projects: [{ id: 'p1', name: 'LEDs', status: 'proposed', expectedReductionTonnesPerYear: 2 }] }), 'projects-update-status': () => ({}),
      'targets-progress': () => ({ onTrack: fair || null, reductionAchievedPct: fair ? 20 : null, expectedReductionPct: 10, currentEmissions: 8, basePeriodEmissions: 10, comparison: { likeForLike: fair, note: '' } }),
    });
    await open('Targets'); expect(screen.getByText('Preview, not set yet')).toBeTruthy(); expect(screen.getByRole('img', { name: /Your plan reaches 8 t/ })).toBeTruthy();
    press('Set target'); await waitFor(() => expect(sent('targets-create')[0]).toMatchObject({ baseCo2eTonnes: 10, reductionPct: 42, scopes: [1, 2, 3] }));
    press(await screen.findByRole('button', { name: 'Check progress' }).then(() => 'Check progress')); expect(await screen.findByText(/no fair comparison yet/)).toBeTruthy();
    fair = true; press('Check progress'); expect(await screen.findByText('On track.')).toBeTruthy();
    type('Status of LEDs', 'approved'); await waitFor(() => expect(sent('projects-update-status')[0]).toEqual({ id: 'p1', status: 'approved' }));
    type('What you will change', 'Van'); type('Tonnes saved a year', '1'); await screen.findByText('LEDs: approved.'); press('Add to plan'); await waitFor(() => expect(sent('projects-create')).toHaveLength(1));
  });
  it('credits: records and retires, and says it checks and subtracts nothing', async () => {
    backend([], { 'offsets-list': () => ({ offsets: [{ id: 'o1', tonnes: 5, project: 'Forest', registry: 'Verra_VCS', vintage: '2025', status: 'active' }] }), 'offsets-retire': () => ({}), 'offsets-purchase': () => ({}), 'recs-purchase': () => ({}) });
    await open('Credits'); expect(screen.getByText(/Nothing here is checked with a registry/)).toBeTruthy();
    press('Record retirement'); press('Save'); expect(await screen.findByText(/gross total does not change/)).toBeTruthy(); expect(sent('offsets-retire')[0]).toMatchObject({ id: 'o1' });
    type('Tonnes', '2'); press('Record it'); await waitFor(() => expect(sent('offsets-purchase')[0]).toMatchObject({ tonnes: 2, registry: 'Verra_VCS' }));
    await screen.findByText('Credit recorded.'); press('Power certificate'); type('MWh', '4'); press('Record it'); await waitFor(() => expect(sent('recs-purchase')[0]).toMatchObject({ mwh: 4, tech: 'solar', registry: 'WREGIS' }));
  });
  it('report: gross with both Scope 2 figures, saved as files, kept and reopened', async () => {
    const line = { id: 'a', date: `${YEAR}-01-01`, label: 'TEST line', factorKey: 'diesel_gallon', amount: 100, unit: 'gallon', co2eTonnes: 1.02, evidenceSource: 'Meter', factorSource: 'EPA', factorEdition: '2024' };
    const report = { framework: 'GHG_Protocol', organization: 'Kept Co', reportingYear: YEAR, generatedAt: `${YEAR}-01-02T00:00:00Z`, methodology: 'Amount × factor.', boundary: 'Operational control', corrections: [], scopes: { scope1: { totalTonnes: 1.02, lineItemCount: 1, lineItems: [line] }, scope2: { totalTonnes: 0, lineItemCount: 0, lineItems: [] }, scope3: { totalTonnes: 0, lineItemCount: 0, lineItems: [] } }, summary: { grossEmissionsTonnes: 1.02, scope1Tonnes: 1.02, scope2Tonnes: 0, scope3Tonnes: 0, retiredOffsetsTonnes: 5, recsRetiredMwh: 0, scope2, totalLineItems: 1, selfReviewedLineItems: 0, selfReviewedPct: 0 } };
    const copy = { id: 'k1', savedAt: `${YEAR}-01-03T00:00:00Z`, year: YEAR, framework: 'GHG_Protocol', organization: 'Kept Co', grossTonnes: 1.02, lines: 1, note: 'Sent' };
    backend([activity()], { 'inventory-report': () => ({ report }), 'inventory-save': () => ({}), 'inventory-saved': (i) => (i.id ? { saved: { ...copy, report } } : { reports: [copy] }), 'inventory-saved-delete': () => ({}) });
    await open('Report'); const sheet = await screen.findByRole('article');
    expect(within(sheet).getByText('Scope 2, market-based')).toBeTruthy(); expect(within(sheet).getByText(/not assured/)).toBeTruthy(); expect(within(sheet).getByText('TEST line')).toBeTruthy();
    type('Organization', 'Harbor'); expect(within(sheet).getByText('Harbor')).toBeTruthy();
    press('CSV'); press('JSON'); expect(await files[0].text).toContain('"Credits retired, not subtracted","5"'); expect(JSON.parse(await files[1].text).organization).toBe('Harbor');
    press('Print or save as PDF'); expect(document.querySelector('iframe')?.contentDocument?.body.textContent).toContain('TEST line');
    press('Keep this copy'); await waitFor(() => expect(sent('inventory-save')[0]).toMatchObject({ year: YEAR, organization: 'Harbor' }));
    fireEvent.click(await screen.findByRole('button', { name: /Sent/ })); expect(await screen.findByText(/as you kept it on/)).toBeTruthy(); press('Back to today’s');
    vi.spyOn(window, 'confirm').mockReturnValue(true); press(/^Delete the/); await waitFor(() => expect(sent('inventory-saved-delete')[0]).toEqual({ id: 'k1' }));
  });
  it('audit trail: says what happened, filters, and opens the record', async () => {
    backend([activity()], { 'audit-trail': () => ({ events: [{ at: `${YEAR}-01-02T10:00:00Z`, action: 'logged', activityId: 'act_1', detail: 'TEST van diesel' }, { at: `${YEAR}-01-01T10:00:00Z`, action: 'voided', detail: 'Other', note: 'twice' }] }) });
    await open('Audit trail'); type('Kind of change', 'voided'); expect(screen.queryByText('TEST van diesel')).toBeNull(); expect(screen.getByText('1 change')).toBeTruthy();
    press('Save as CSV'); expect(await files[0].text).toContain('"Voided"'); type('Kind of change', ''); press('TEST van diesel');
    expect(await screen.findByLabelText('Chosen record')).toBeTruthy();
  });
});
