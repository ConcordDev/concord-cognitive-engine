/**
 * The records behind Earth. Nine kinds of field record keep what was typed and
 * give it back; the mine plan and the seismic screen run against the real
 * server actions and never call their estimates an official statement.
 */
import React from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

type Row = Record<string, unknown>;
type Item = { id: string; title: string; data: Row; meta: Row };
type Handler = (ctx: Row, artifact: Row, params: Row) => unknown;
const actions = new Map<string, Handler>();
const run = async (domain: string, name: string, data: Row, params: Row) => {
  const fn = actions.get(`${domain}.${name}`);
  if (!fn) throw new Error(`No action called ${domain}.${name}`);
  return JSON.parse(JSON.stringify(await fn({ actor: { userId: 'ann' }, userId: 'ann' }, { id: null, data, meta: {} }, params))) as { ok: boolean; result?: Row; error?: string };
};
let refuse: unknown = null;
const store = vi.hoisted(() => ({ rows: {} as Record<string, unknown[]>, bump: () => {} }));
vi.mock('@/lib/api/client', () => ({
  api: { get: vi.fn(), post: vi.fn() },
  lensRun: async (d: string, n: string, input: Row = {}) => ({ data: await run(d, n, input, input) }),
  apiHelpers: { lens: { runDomain: async (d: string, n: string, a: { input?: Row }) => { const i = a.input ?? {}; return { data: await run(d, n, (i.artifact as { data?: Row })?.data ?? {}, i) }; } } },
}));
vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: (_d: string, type: string) => {
    const rows = (store.rows[type] ??= []) as Item[];
    const set = (next: Item[]) => { if (refuse) throw refuse; store.rows[type] = next; store.bump(); };
    return {
      items: rows, isLoading: false, isError: false, error: null, refetch: vi.fn(),
      create: async (p: Omit<Item, 'id'>) => set([...rows, { ...p, id: `r${rows.length + 1}` }]),
      update: async (id: string, p: Partial<Item>) => set(rows.map((r) => (r.id === id ? { ...r, ...p } : r))),
      remove: async (id: string) => set(rows.filter((r) => r.id !== id)),
    };
  },
}));
vi.mock('next/dynamic', () => ({ default: () => ({ markers }: { markers?: unknown[] }) => <p>map with {markers?.length ?? 0} pins</p> }));

import { FieldOpsPanel, type FieldOpsKind } from '@/components/environment/FieldOpsPanel';
import { SeismicHazardPanel } from '@/components/geology/SeismicHazardPanel';
import { MinePlanWorkbench } from '@/components/mining/MinePlanWorkbench';
import { KeyboardProvider } from '@/lib/keyboard';

const press = async (name: string | RegExp, el: HTMLElement = document.body) => { await act(async () => { fireEvent.click(within(el).getAllByRole('button', { name })[0]); }); };
const fill = (el: Element, value: string) => fireEvent.change(el, { target: { value } });
const says = (t: string | RegExp) => waitFor(() => expect(document.body.textContent).toMatch(t));
const labelled = (t: string) => screen.getByText(t).parentElement!.querySelector('input')!;
let files: Blob[] = [];
const file = () => new Promise<string>((done) => { const r = new FileReader(); r.onload = () => done(String(r.result)); r.readAsText(files.at(-1)!); });

beforeAll(async () => {
  const add = (d: string, n: string, f: Handler) => { actions.set(`${d}.${n}`, f); };
  for (const m of [await import('../../server/domains/mining.js'), await import('../../server/domains/geology.js')]) (m as unknown as { default: (r: typeof add) => void }).default(add);
  URL.createObjectURL = vi.fn((b: Blob) => { files.push(b); return 'blob:x'; }) as typeof URL.createObjectURL; URL.revokeObjectURL = vi.fn();
  HTMLAnchorElement.prototype.click = vi.fn();
});
beforeEach(() => { (globalThis as unknown as Row)._concordSTATE = { dtus: new Map() }; (globalThis as unknown as Row)._concordSaveStateDebounced = () => {}; store.rows = {}; files = []; refuse = null; });

const client = new QueryClient();
function Desk({ kind, view }: { kind: FieldOpsKind; view?: 'dashboard' }) {
  const [, tick] = React.useReducer((n: number) => n + 1, 0);
  React.useEffect(() => { store.bump = tick; }, []);
  return <QueryClientProvider client={client}><KeyboardProvider><FieldOpsPanel kind={kind} initialView={view} /></KeyboardProvider></QueryClientProvider>;
}
/** Types something different into every box of the open form, and says what it typed. */
function fillAll(form: HTMLElement) {
  const typed: string[] = [];
  form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('input, textarea, select').forEach((el, i) => {
    if (el instanceof HTMLSelectElement) { const o = el.options[Math.min(1, el.options.length - 1)]; fill(el, o.value); typed.push(o.value); return; }
    if (el.type === 'checkbox') { fireEvent.click(el); return; }
    const value = el.type === 'number' ? String(i + 1) : el.type === 'date' ? '2020-03-04' : el.type === 'time' ? '09:30' : `entry ${i}`;
    fill(el, value); typed.push(value);
  });
  return typed;
}
const KINDS: [FieldOpsKind, string][] = [['Sites', 'Site'], ['Species', 'Species'], ['Sampling', 'EnvironmentalSample'], ['Trails', 'TrailAsset'], ['Waste', 'WasteStream'], ['Compliance', 'ComplianceRecord'], ['Carbon', 'CarbonEntry'], ['Resources', 'ResourceMetric'], ['Goals', 'SustainabilityGoal']];

describe('field records', () => {
  it.each(KINDS)('%s: keeps every box that was filled in, reopens it, exports it and deletes it', async (kind, type) => {
    const label = type.replace(/([a-z])([A-Z])/g, '$1 $2');
    render(<Desk kind={kind} />);
    await press(new RegExp(`^(New|Add) ${label}`));
    const save = () => screen.getByRole('button', { name: `Create ${label}` });
    expect(save()).toBeDisabled();
    const form = screen.getByPlaceholderText('Record title...').parentElement!.parentElement!;
    const typed = fillAll(form);
    await act(async () => { fireEvent.click(save()); });
    const [row] = store.rows[type] as Item[];
    const kept = JSON.stringify(row);
    for (const value of typed) expect(kept).toContain(value);
    expect(screen.getAllByText(row.title).length).toBeGreaterThan(0);
    await press('More'); await press('Less');

    await press('Edit'); fill(screen.getByPlaceholderText('Record title...'), 'Renamed'); await press(`Update ${label}`);
    expect((store.rows[type] as Item[])[0]).toMatchObject({ title: 'Renamed', data: row.data });

    await act(async () => { fireEvent.click(screen.getByTitle('Export CSV')); }); expect(await file()).toContain('"Renamed"');
    await act(async () => { fireEvent.click(screen.getByTitle('Export GeoJSON')); }); expect(JSON.parse(await file()).type).toBe('FeatureCollection');

    await press('Delete Renamed'); expect(store.rows[type]).toHaveLength(1);
    await press('Confirm delete Renamed'); expect(store.rows[type]).toHaveLength(0);
  });

  it('keeps the form open and says why when the server refuses', async () => {
    refuse = { response: { data: { errors: ['Site needs a name.'] } } };
    render(<Desk kind="Sites" />); await press(/^(New|Add) Site/);
    fill(screen.getByPlaceholderText('Record title...'), 'Creek'); await press('Create Site');
    await says('Site needs a name.'); expect(screen.getByPlaceholderText('Record title...')).toHaveValue('Creek');
  });

  it('leaves Field Log visits out of the lab samples', () => {
    store.rows.EnvironmentalSample = [{ id: 'v', title: 'Tuesday walk', data: { kind: 'field-visit' }, meta: {} }, { id: 's', title: 'Creek pH', data: { parameter: 'pH', value: 7 }, meta: { status: 'active' } }];
    render(<Desk kind="Sampling" />);
    expect(screen.queryByText('Tuesday walk')).toBeNull(); expect(screen.getByText('Creek pH')).toBeInTheDocument();
  });

  it('adds up the overview from the records themselves', () => {
    const at = (title: string, data: Row): Item => ({ id: title, title, data, meta: { status: 'active' } });
    store.rows.TrailAsset = [at('North', { length: 2.5, condition: 'good' }), at('South', { length: 4, condition: 'closed' })];
    store.rows.Species = [at('Heron', { conservationStatus: 'EN', populationTrend: 'declining' })];
    store.rows.ComplianceRecord = [at('Permit', { expirationDate: '2001-01-01', complianceScore: 80 })];
    render(<Desk kind="Trails" view="dashboard" />);
    expect(document.body.textContent).toMatch(/6\.5/); expect(document.body.textContent).toMatch(/80/);
  });
});

describe('the mine plan', () => {
  it('works out a pit and a practice estimate, and never calls it an official statement', async () => {
    render(<MinePlanWorkbench />);
    await press('Design pit shell'); await says(/strip ratio 3:1/);
    // Shares the person has not entered are not guessed.
    await press('Compute practice estimate'); await waitFor(() => expect(document.querySelector('.text-red-300')?.textContent).toBeTruthy());
    fill(labelled('Measured % (you enter)'), '50'); fill(labelled('Indicated % (you enter)'), '30'); fill(labelled('Inferred % (you enter)'), '20');
    fill(screen.getByPlaceholderText(/^e\.g\. open-pit/), 'open pit, permits pending');
    await press('Compute practice estimate');
    // 80% of 5,000,000 t is measured or indicated.
    await says(/4,000,000 t/); await says(/Practice estimate only/);
    expect(document.body.textContent).not.toMatch(/JORC 2012|compliant/);
  });

  it('says what is missing before it can optimise a pit', async () => {
    render(<MinePlanWorkbench />); await press('Optimize pit shell');
    await says(/drill|hole|block/i);
  });
});

describe('the seismic screen', () => {
  const show = () => render(<QueryClientProvider client={client}><SeismicHazardPanel /></QueryClientProvider>);
  it('shows the screen with its limits, beside what USGS answers', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ response: { data: { ss: 1.5, s1: 0.6, sds: 1.2, sd1: 0.68, sdc: 'D', pga: 0.6, tl: 12 } } }) })));
    show();
    fireEvent.change(screen.getByLabelText('Latitude'), { target: { value: '37.7749' } });
    fireEvent.change(screen.getByLabelText('Longitude'), { target: { value: '-122.4194' } });
    await press(/Analyze/);
    await says(/100% adjusted risk/); await says(/not engineering design/); await says(/SDC D/);
    vi.unstubAllGlobals();
  });
  it('starts with no example site and waits for one before analyzing', () => {
    show();
    expect(screen.getByLabelText('Latitude')).toHaveValue(null);
    expect(screen.getByLabelText('Longitude')).toHaveValue(null);
    expect(screen.getAllByRole('button', { name: /Analyze/ })[0]).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Latitude'), { target: { value: '41.7004' } });
    expect(screen.getAllByRole('button', { name: /Analyze/ })[0]).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Longitude'), { target: { value: '-73.921' } });
    expect(screen.getAllByRole('button', { name: /Analyze/ })[0]).toBeEnabled();
  });
});
