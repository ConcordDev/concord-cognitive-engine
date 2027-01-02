/**
 * The Platform, driven against the real fitness domain (server/domains/fitness.js), so a wrong
 * field name or a save that doesn't save fails here. Only the network, the map and the phone's
 * location are stood in for.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { act as flush, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Handler = (ctx: unknown, artifact: unknown, params: unknown) => unknown;
type Result = { ok: boolean; error?: string; result?: Record<string, never> & { [k: string]: unknown } };
const h = vi.hoisted(() => ({ guest: false, who: 'ana' as string | null, offline: false, on: new Map<string, unknown>(), calls: [] as string[], refresh: vi.fn(), old: [] as unknown[], remove: vi.fn(async () => {}) }));
const lensRun = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ lensRun, api: { get: vi.fn(async () => ({ data: {} })), post: vi.fn(async () => ({ data: {} })) } }));
vi.mock('@/lib/guest', () => ({ useGuest: () => h.guest }));
vi.mock('@/lib/hooks/use-lens-data', () => ({ useLensData: () => ({ items: h.old, remove: h.remove }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: h.refresh, replace: vi.fn(), push: vi.fn() }), useSearchParams: () => new URLSearchParams(), usePathname: () => '/lenses/fitness' }));
vi.mock('next/dynamic', () => ({ default: () => ({ route }: { route: unknown[] }) => <i data-testid="map">{route.length}</i> }));
vi.mock('@/components/threads/WorkThread', () => ({ WorkThread: ({ on }: { on: string }) => <i data-testid="thread">{on}</i> }));

import ThePlatform from '@/components/fitness/ThePlatform';
import { TrainingWeek } from '@/components/fitness/TrainingWeek';
import SharedWorkout from '@/components/fitness/platform/SharedWorkout';
import { readActivityFile, readAppleHealth, readDailyCsv, readSessions, setsCsv, toGpx } from '@/components/fitness/platform/files';
import { gymPlates, loadBar, sideText, warmups } from '@/components/fitness/platform/plates';
import { clock, far, saySet, secsOf, speed, type Board } from '@/components/fitness/platform/kit';

// Loaded by Node itself: the server reads its exercise list from disk, which Vite would turn into a web address.
const registerFitness = (createRequire(import.meta.url)('../../server/domains/fitness.js') as { default: unknown }).default;
const g = globalThis as unknown as Record<string, unknown>, SQUAT = 'Barbell_Squat', PLANK = 'Plank';
const ask = async (name: string, input: Record<string, unknown> = {}, who: string | null = h.who): Promise<Result> => (await (h.on.get(name) as Handler)(who ? { actor: { userId: who, displayName: who } } : {}, null, structuredClone(input))) as Result;
const must = async <T = Record<string, unknown>>(name: string, input: Record<string, unknown> = {}, who?: string) => { const r = await ask(name, input, who ?? h.who); expect(r.error, name).toBeUndefined(); return r.result as unknown as T; };
const board = (who?: string) => must<Board>('floor-board', {}, who);
const button = (name: RegExp | string, at: { getByRole: typeof screen.getByRole } = screen) => at.getByRole('button', { name });
const press = async (name: RegExp | string, at?: { getByRole: typeof screen.getByRole }) => { await waitFor(() => expect(button(name, at)).toBeEnabled()); await flush(async () => { fireEvent.click(button(name, at)); }); };
const type = (label: RegExp | string, value: string, at: { getByLabelText: typeof screen.getByLabelText } = screen) => fireEvent.change(at.getByLabelText(label), { target: { value } });
const part = (name: RegExp | string) => within(screen.getByRole('region', { name }));
const slip = (name: RegExp | string) => within(screen.getByRole('form', { name }));
const send = async (name: RegExp | string) => { await flush(async () => { fireEvent.submit(screen.getByRole('form', { name })); }); };
const pickFile = async (label: string, ...files: File[]) => { await flush(async () => { fireEvent.change(screen.getByLabelText(label), { target: { files } }); }); };
const file = (name: string, text: string | ArrayBuffer) => { const bytes = typeof text === 'string' ? new TextEncoder().encode(text) : new Uint8Array(text), f = new File([bytes], name); if (!f.text) f.text = async () => new TextDecoder().decode(bytes); if (!f.arrayBuffer) f.arrayBuffer = async () => bytes.slice().buffer; return f; };
const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const plus = (n: number) => new Date(Date.parse(today()) + n * 86400000).toISOString().slice(0, 10);
const track = (n = 200, step = 0.0001) => Array.from({ length: n }, (_, i) => ({ lat: 51 + i * step, lon: -1, ele: 20 + (i % 40), t: i * 4, hr: 130 + (i % 30) }));
const gpx = (n = 200) => toGpx('Canal', track(n), '2026-05-04T07:00:00Z');
let saved: Blob[] = [];
/** What the three lights are saying. */
const lights = () => document.querySelector('[data-call][role]')?.textContent || '';

beforeEach(() => {
  h.guest = false; h.who = 'ana'; h.offline = false; h.on.clear(); h.calls = []; h.old = []; saved = []; localStorage.clear();
  const kept = new Map<string, { id: string }[]>(); g._concordSTATE = { wellnessLens: { metrics: kept } }; g._concordSaveStateDebounced = () => {};
  let n = 0; g.__concordLensActions = new Map([['calendar.events-create', async (_c: unknown, _a: unknown, input: object) => ({ ok: true, result: { event: { id: `e${++n}`, ...input } } })], ['calendar.events-delete', async () => ({ ok: true, result: {} })]]);
  g.__concordRunMacro = async (domain: string, name: string, input: Record<string, unknown>, ctx: { actor: { userId: string } }) => {
    const well = kept.get(ctx?.actor?.userId) || []; if (ctx?.actor?.userId) kept.set(ctx.actor.userId, well);
    if (name === 'metrics-log') { const metric = { id: `m${++n}`, ...input }; well.push(metric); return { ok: true, result: { metric } }; }
    if (name === 'metrics-delete') { const i = well.findIndex((m) => m.id === input.id); if (i < 0) return { ok: false, error: 'not found' }; well.splice(i, 1); return { ok: true, result: {} }; }
    return { ok: true, result: {} };
  };
  (registerFitness as (r: (d: string, name: string, f: Handler) => void) => void)((_d, name, f) => h.on.set(name, f));
  lensRun.mockReset(); lensRun.mockImplementation(async ({ action, input }: { action: string; input: Record<string, unknown> }) => { h.calls.push(action); if (h.offline) return { data: { ok: false, error: 'Network Error', status: 0 } }; return { data: await ask(action, input) }; });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => { const u = String(url); if (u.startsWith('/fitness/')) return { ok: true, json: async () => JSON.parse(readFileSync(`public${u}`, 'utf8')) }; const r = u.startsWith('/api/public-share/workout/') ? await ask('floor-workout-page', { slug: decodeURIComponent(u.split('/').at(-1)!) }, null) : { ok: false }; return { ok: r.ok, json: async () => r }; }));
  URL.createObjectURL = vi.fn((b: Blob) => { saved.push(b); return 'blob:x'; }) as never; URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });
const start = async (more: Record<string, unknown> = {}) => { await must('floor-settings-save', { unit: 'kg', dist: 'km', name: 'Ana', ...more }); };
const show = async (p: Parameters<typeof ThePlatform>[0] = {}) => { const r = render(<ThePlatform {...p} />); await screen.findByRole('navigation', { name: 'Fitness rooms' }); return r; };

describe('a first visit', () => {
  it('asks for units once, and keeps the answer', async () => {
    await show(); await press('Pounds'); await press('Miles'); await press('Step on');
    await screen.findByRole('region', { name: 'Next' }); expect((await board()).settings).toMatchObject({ unit: 'lb', dist: 'mi', set: true });
  });
  it('starts on pounds and miles for US English, kilograms and kilometres otherwise', async () => {
    const lang = vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US');
    const us = await show();
    expect(screen.getByRole('button', { name: 'Pounds' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Miles' })).toHaveAttribute('aria-pressed', 'true');
    us.unmount();
    lang.mockReturnValue('de-DE');
    await show();
    expect(screen.getByRole('button', { name: 'Kilograms' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Kilometres' })).toHaveAttribute('aria-pressed', 'true');
    lang.mockRestore();
  });
  it('says when it could not open, and tries again', async () => {
    await start(); h.offline = true; render(<ThePlatform />); expect(await screen.findByRole('alert')).toHaveTextContent('The gym would not open'); h.offline = false; await press('Try again'); await screen.findByRole('region', { name: 'Next' });
  });
  it('lets a visitor train in the sample and saves nothing', async () => {
    h.guest = true; h.who = null; await show({ room: 'lift' }); expect(screen.getByText('This is a sample.')).toBeInTheDocument(); expect(screen.getByRole('link', { name: 'Start your own, free' })).toBeInTheDocument();
    await press('Log set'); await waitFor(() => expect(lights()).toMatch(/Saved|A best/)); expect(h.calls.filter((x) => x !== 'floor-exercises').every((x) => x === 'floor-sample')).toBe(true);
    cleanup(); for (const room of ['today', 'activities', 'plan', 'body', 'coach', 'club'] as const) { await show({ room }); expect(screen.getByText('This is a sample.')).toBeInTheDocument(); expect(screen.queryByRole('alert')).toBeNull(); cleanup(); }
  }, 60_000);
  it('opens the sample from an account and comes back', async () => {
    await start(); await show(); await press('Units and plates'); await press('Look around the sample'); await screen.findByText('This is a sample.'); await press('Back to mine'); await waitFor(() => expect(screen.queryByText('This is a sample.')).toBeNull());
  });
});

describe('lifting', () => {
  it('starts empty, finds an exercise, logs, corrects, takes back and finishes', async () => {
    await start(); await show({ room: 'lift' }); await press('Start empty'); await screen.findByText('What’s next?');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'barbell squat' } }); await press(/^Barbell Squatquad/); await screen.findByRole('heading', { level: 1, name: 'Barbell Squat' });
    type(/^Weight\s*kg/, '60'); type('Reps', ''); await press('Log set'); expect(screen.getByRole('alert')).toHaveTextContent('How many reps'); type('Reps', '5'); await press('Log set');
    await waitFor(async () => expect((await board()).live?.lifts[0].sets).toHaveLength(1)); await waitFor(() => expect(lights()).toMatch(/Saved|A best/));
    expect(screen.getByRole('button', { name: 'Skip rest' })).toBeInTheDocument(); for (const b of ['+30 s', '−30 s', 'Pause', 'Carry on', 'Sound on', 'Skip rest']) await press(b);
    await press('Change set 1'); const f = slip('Change this set'); type(/^Weight\s*kg/, '62.5', f); await press('Save the change'); await waitFor(async () => expect((await board()).live?.lifts[0].sets[0].kg).toBe(62.5));
    await press('This hurts'); await waitFor(async () => expect((await board()).live?.lifts[0].pain).toBe(true)); await press('Add a note'); type('Note, shown next time', 'Low bar'); await flush(async () => { fireEvent.submit(screen.getByLabelText('Note, shown next time').closest('form')!); }); await waitFor(async () => expect((await board()).live?.lifts[0].note).toBe('Low bar'));
    await press('Finish'); await press('Hard'); type('Anything to remember', 'Good day'); await press('Finish session'); await waitFor(async () => expect((await board()).sessions).toHaveLength(1));
    expect((await board()).sessions[0]).toMatchObject({ effort: 'hard', note: 'Good day', kg: 312.5 }); await screen.findByRole('button', { name: 'Do it again' }); expect(screen.getByTestId('thread')).toHaveTextContent('fitness.session:');
  });
  it('keeps the numbers after a refused set and shows why', async () => {
    await start(); const s = await must<{ session: { id: string } }>('floor-start', { id: 'press-aaaa' }); await must('floor-lift-add', { sessionId: s.session.id, id: 'press-bbbb', ex: SQUAT }); await show({ room: 'lift' });
    type(/^Weight\s*kg/, '1400'); type('Reps', '400'); const real = h.on.get('floor-set-save'); h.on.set('floor-set-save', () => ({ ok: false, error: 'That is more than anyone has lifted.' })); await press('Log set');
    await screen.findByText('That is more than anyone has lifted.'); expect(screen.getByLabelText(/^Weight\s*kg/)).toHaveValue('1400'); h.on.set('floor-set-save', real); expect((await board()).live?.lifts[0].sets).toHaveLength(0);
  });
  it('holds a set on the device with no signal, and sends it when there is one', async () => {
    await start(); const s = await must<{ session: { id: string } }>('floor-start', { id: 'press-aaaa' }); await must('floor-lift-add', { sessionId: s.session.id, id: 'press-bbbb', ex: SQUAT }); await show(); await press('Lift');
    h.offline = true; type(/^Weight\s*kg/, '60'); type('Reps', '5'); await press('Log set'); await screen.findByText('On this device'); expect(screen.getByText('Waiting')).toBeInTheDocument(); expect((await board()).live?.lifts[0].sets).toHaveLength(0);
    await press('Today'); expect(await screen.findByText(/1 change is waiting on this device/)).toBeInTheDocument(); cleanup();
    h.offline = false; await show({ room: 'lift' }); await waitFor(async () => expect((await board()).live?.lifts[0].sets).toHaveLength(1)); await waitFor(() => expect(screen.queryByText('Waiting')).toBeNull());
  });
  it('times a hold, moves a lift, takes one out and discards the session', async () => {
    await start(); const s = await must<{ session: { id: string } }>('floor-start', { id: 'press-aaaa' }), sessionId = s.session.id; await must('floor-lift-add', { sessionId, id: 'press-bbbb', ex: PLANK }); await must('floor-lift-add', { sessionId, id: 'press-cccc', ex: SQUAT }); await show({ room: 'lift' });
    await press('Start the hold'); await press('Stop'); type('Seconds', '45'); await press('Log set'); await waitFor(async () => expect((await board()).live?.lifts[0].sets[0]?.secs).toBe(45));
    await press('Reorder'); await press('Move Barbell Squat up'); await waitFor(async () => expect((await board()).live?.lifts[0].name).toBe('Barbell Squat')); await press('Take out Plank'); await press('Yes, take out Plank'); await waitFor(async () => expect((await board()).live?.lifts).toHaveLength(1));
    await press(/^Discard/); await press(/^Yes, discard/); await waitFor(async () => expect((await board()).live).toBeNull());
  });
  it('builds a workout, shares it, changes it and starts it', async () => {
    await start(); await show({ room: 'lift' }); await press('Build a workout'); type('Name', 'Leg day'); fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'my sled push' } }); await press(/Add “my sled push”/); await press('Add an exercise'); fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'plank' } }); await press(/^Plank/);
    type('What it’s for', 'Tuesday'); fireEvent.change(screen.getAllByLabelText('Sets')[0], { target: { value: '4' } }); await press('Move Plank up'); await press('Save workout'); await waitFor(async () => expect((await board()).routines).toHaveLength(1)); const r = (await board()).routines[0]; expect(r.lifts.map((l) => l.name)).toEqual(['Plank', 'my sled push']); expect(r.lifts[1].sets).toBe(4);
    await press('Make a link'); await screen.findByRole('button', { name: 'Stop sharing' }); const slug = (await board()).shared[r.id].link.split('/').at(-1)!; expect((await ask('floor-workout-page', { slug }, null)).ok).toBe(true); await press('Stop sharing'); await waitFor(async () => expect((await ask('floor-workout-page', { slug }, null)).ok).toBe(false));
    await press('Back'); await press('Start Leg day'); await waitFor(async () => expect((await board()).live?.name).toBe('Leg day'));
  });
  it('opens an old session, corrects it, keeps it as a workout and deletes it', async () => {
    await start(); const { session } = await must<{ session: { id: string } }>('floor-start', { id: 'press-aaaa', name: 'Old one' }); await must('floor-lift-add', { sessionId: session.id, id: 'press-bbbb', ex: SQUAT }); await must('floor-set-save', { sessionId: session.id, liftId: 'press-bbbb', id: 'press-cccc', weight: 100, reps: 5 }); await must('floor-finish', { sessionId: session.id }); const id = (await board()).sessions[0].id;
    await show({ room: 'lift', open: id }); await press(/set 1.*Change it/); type('Weight, kg', '105', slip('Change this set')); await send('Change this set'); await waitFor(async () => expect((await board()).sessions[0].lifts[0].sets[0].kg).toBe(105));
    await press('Change the details'); type('Name', 'Heavy day', slip('Session details')); await send('Session details'); await waitFor(async () => expect((await board()).sessions[0].name).toBe('Heavy day'));
    await press('Barbell Squat'); await screen.findByText('Every time'); await press('Back'); await press(/Heavy day/); await press('Keep as a workout'); await waitFor(async () => expect((await board()).routines).toHaveLength(1)); await press('Back'); await press(/Heavy day.*1 set/); await press('Delete Heavy day'); await press('Yes, delete Heavy day'); await waitFor(async () => expect((await board()).sessions).toHaveLength(0));
  });
  it('brings in a history from Strong', async () => {
    await start(); await show({ room: 'lift' }); await press('Bring in your history'); await pickFile('Your .csv file', file('strong.csv', 'Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,Notes,Workout Notes,RPE\n2026-01-05 07:00:00,Push,45m,Bench Press (Barbell),1,80,5,0,0,,,\n2026-01-05 07:00:00,Push,45m,Bench Press (Barbell),2,80,4,0,0,,,\n'));
    await screen.findByText(/from Strong, 2 sets/); await press('Kilograms'); await press('Add them to my log'); await waitFor(async () => expect((await board()).sessions[0]?.lifts[0]).toMatchObject({ name: 'Barbell Bench Press' }));
    await pickFileAgain();
    async function pickFileAgain() { await press('Bring in your history'); await pickFile('Your .csv file', file('no.csv', 'a,b\n1,2\n')); expect(await screen.findByRole('alert')).toBeInTheDocument(); }
  });
});

describe('runs and rides', () => {
  it('takes one typed in, refuses a bad time, and minds the shoes', async () => {
    await start(); await must('floor-gear-save', { name: 'Blue pair', kind: 'shoes', used: 10, until: 14 }); await show({ room: 'activities' }); type('Distance, km', '5'); type('Time', 'soon'); await send('Activity'); expect(screen.getByRole('alert')).toHaveTextContent('28:40'); type('Time', '25:00'); fireEvent.change(screen.getByLabelText('Shoes or bike'), { target: { value: (await board()).gear[0].id } }); await send('Activity');
    await screen.findByRole('region', { name: 'Run' }); expect((await board()).activities[0]).toMatchObject({ km: 5, secs: 1500 }); expect(screen.getByText('Past the distance you set')).toBeInTheDocument();
    await press('Change it'); type('Name', 'Dawn run', slip('Activity')); await send('Activity'); await waitFor(async () => expect((await board()).activities[0].name).toBe('Dawn run')); await press(/^Blue pair/); await press('Put away'); await waitFor(async () => expect((await board()).gear[0].retired).toBe(true));
    await press('Delete Dawn run'); await press('Yes, delete Dawn run'); await waitFor(async () => expect((await board()).activities).toHaveLength(0));
  });
  it('reads a watch file, splits it, times a stretch, maps it, exports it and keeps a photo', async () => {
    await start({ age: 40 }); await show({ room: 'activities', open: 'file' }); await pickFile('Activity files', file('canal.gpx', gpx()), file('broken.gpx', '<gpx'), file('notes.txt', 'hi')); await screen.findByText(/That file is damaged/); await press('Add it'); await screen.findByRole('region', { name: 'Splits' });
    for (const n of ['Height', 'Heart rate']) expect(screen.getByRole('region', { name: n })).toBeInTheDocument();
    await press('Time a stretch of this'); type('Name', 'The straight', slip('New stretch')); await send('New stretch'); await waitFor(async () => expect((await board()).stretches).toHaveLength(1)); await press('Show on a map'); expect(await screen.findByTestId('map')).toHaveTextContent(/\d{2,}/); await press('Save as GPX'); await waitFor(() => expect(saved).toHaveLength(1));
    vi.stubGlobal('createImageBitmap', async () => ({ width: 2800, height: 1400 })); vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() } as never); vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/jpeg;base64,AAAA');
    await pickFile('Add a photo', file('a.jpg', 'x')); expect(await screen.findByAltText('From Canal')).toHaveAttribute('src', 'data:image/jpeg;base64,AAAA'); await press('Delete this photo'); await press('Yes, delete this photo'); await waitFor(() => expect(screen.queryByAltText('From Canal')).toBeNull());
  });
  it('records with the phone, pauses and saves', async () => {
    await start(); let tell: (p: unknown) => void = () => {}, fail: (e: unknown) => void = () => {}; const clearWatch = vi.fn(); Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { watchPosition: (a: never, b: never) => { tell = a; fail = b; return 1; }, clearWatch } });
    await show({ room: 'activities', open: 'record' }); const at = part('Record now'); await press('Start', at); await flush(async () => fail({ code: 1 })); expect(at.getByRole('alert')).toHaveTextContent('Allow location'); const t0 = Date.now() - 600_000;
    await flush(async () => { tell({ timestamp: t0, coords: { latitude: 51, longitude: -1, altitude: null, accuracy: 90 } }); }); expect(at.getByText(/Still finding you/)).toBeInTheDocument();
    for (let i = 0; i < 24; i++) await flush(async () => { tell({ timestamp: t0 + i * 10_000, coords: { latitude: 51 + i * 0.0004, longitude: -1, altitude: 10, accuracy: 5 } }); }); expect(at.getByRole('heading', { level: 1 })).toHaveTextContent('1.02 km'); const now = Date.now(); vi.spyOn(Date, 'now').mockImplementation(() => now + 400_000); await waitFor(() => expect(at.getByText(/^6:4/)).toBeInTheDocument(), { timeout: 3000 }); await press('Pause', at); expect(clearWatch).toHaveBeenCalled();
    await waitFor(() => expect(localStorage.getItem('concord.fitness.recording')).toContain('51')); await press('Save it', at); await waitFor(async () => expect((await board()).activities[0]?.km).toBeCloseTo(1.02, 1)); expect(localStorage.getItem('concord.fitness.recording')).toBeNull(); Reflect.deleteProperty(navigator, 'geolocation');
  });
});

describe('the plan', () => {
  it('lays out a block, puts a day on the calendar, moves it and sets a target', async () => {
    await start(); await show({ room: 'plan' }); await press('Build me a plan'); fireEvent.change(screen.getByLabelText('To'), { target: { value: Object.keys((await board()).plan.aims).find((k) => !['strength', 'muscle'].includes(k)) } }); await press('Sun', slip('Build me a plan')); await send('Build me a plan'); await press(/^Put/, part('Lay out a block')); await waitFor(async () => expect((await board()).plan.days.length).toBeGreaterThan(8));
    await press('Add a day'); await press('Something else', slip('A day for the plan')); type('Call it', 'Swim club'); type('Minutes', '40'); await send('A day for the plan'); await waitFor(async () => expect((await board()).plan.days.some((d) => d.title === 'Swim club')).toBe(true)); await press(/^Swim club/); await send('Put it on my calendar'); await screen.findByText(/^On your calendar/); await press('Take it off'); await screen.findByRole('form', { name: 'Put it on my calendar' });
    type('Move to', plus(2), slip('Move it')); await send('Move it'); await waitFor(async () => expect((await board()).plan.days.find((d) => d.title === 'Swim club')?.date).toBe(plus(2)));
    await press('Add a target'); type('Target', '4', slipLoose()); await send('Add a target'); await waitFor(async () => expect((await board()).goals).toHaveLength(1)); await press('Delete this target'); await press('Yes, delete this target'); await waitFor(async () => expect((await board()).goals).toHaveLength(0));
    function slipLoose() { const f = screen.getByRole('form', { name: 'Add a target' }), i = f.querySelector('input[name="target"]')!; return { getByLabelText: (() => i) as never }; }
  });
  it('lets missed days go, and puts them back', async () => {
    await start(); await must('floor-plan-day-save', { date: plus(-1), kind: 'run', title: 'Missed run', distance: 5 }); await show({ room: 'plan' }); await press('Let it go'); await waitFor(async () => expect((await board()).plan.missed).toBe(0)); await press(/undo|put (it|them) back/i); await waitFor(async () => expect((await board()).plan.missed).toBe(1)); await press('Pick up where I stopped'); await waitFor(async () => expect((await board()).plan.missed).toBe(0));
  });
});

describe('body, units and what other people see', () => {
  it('keeps readings, reads a sheet and measures', async () => {
    await start(); await show({ room: 'body' }); type('Weight, kg', '80'); type('Sleep, hours', '7.5'); await send('Add a reading'); await waitFor(async () => expect((await board()).body.rows).toHaveLength(2)); await press('Add measurements'); type(/^Waist/, '84'); await send('Tape measure'); await screen.findByText(/^Waist 84 cm/);
    await press('Open an export'); await pickFile('Health export', file('w.csv', `date,weight,resting hr\n${plus(-3)},79.5,55\n${plus(-2)},79.8,54\n`)); await screen.findByText(/2 weigh-ins/); await press('Add them'); await waitFor(async () => expect((await board()).body.rows).toHaveLength(6)); await press('6 months');
    await press(/^Delete sleep on/); await press(/^Yes, delete sleep on/); await waitFor(async () => expect((await board()).body.rows.some((r) => r.kind === 'sleep')).toBe(false));
  });
  it('changes units, plates and zones, and hands everything over as files', async () => {
    await start(); await show(); await press('Units and plates'); await press('Pounds'); await waitFor(async () => expect((await board()).settings.unit).toBe('lb')); await press('Miles'); await press('More 45 lb pairs'); type('Bar weight, lb', '45'); await send('Bar'); await screen.findByText('Bar and plates saved.'); type('Age', '30'); await send('Heart rate'); await screen.findByText(/208 − 0.7 × 30/); type('Name for your coach', 'Ana B'); await send('Rest and name'); await waitFor(async () => expect((await board()).settings.name).toBe('Ana B'));
    await press('Every set, as CSV'); await press('Everything, as JSON'); await waitFor(() => expect(saved.map((x) => x.type)).toEqual(['text/csv', 'application/json'])); await press('Done'); await screen.findByRole('region', { name: 'Next' });
  });
  it('runs a group from both ends', async () => {
    await start(); await show({ room: 'coach' }); await press('Start a group'); type('Group', 'Morning crew'); type('Your name, as they know you', 'Coach Ana'); await send('Start a group'); await waitFor(async () => expect((await board()).coaching.mine).toHaveLength(1)); const code = (await board()).coaching.mine[0].code; cleanup();
    h.who = 'bo'; await start({ name: 'Bo' }); await show({ room: 'coach' }); type('The code they gave you', code); await flush(async () => { fireEvent.submit(screen.getByLabelText('The code they gave you').closest('form')!); }); await screen.findByText(/What may Coach Ana see/); await send('Join Morning crew'); await waitFor(async () => expect((await board()).coaching.with).toHaveLength(1)); cleanup();
    h.who = 'ana'; await show({ room: 'coach' }); type('Find one person', 'bo'); await flush(async () => { fireEvent.submit(screen.getByLabelText('Find one person').closest('form')!); }); await press('Bo'); await screen.findByRole('region', { name: 'Bo' }); await press('Send Bo something'); type('Kilometres', '6', loose('Send something', 'km')); type('Title', 'Easy six', loose('Send something', 'title')); await send('Send something'); await screen.findByText('No answer yet'); cleanup();
    h.who = 'bo'; await show(); await screen.findByText(/Your coach sent 1 session/); await press('Have a look'); await press(/^Put it in/); await waitFor(async () => expect((await board()).plan.days.some((d) => d.title === 'Easy six')).toBe(true)); await send('What Coach Ana sees'); await press('Leave Morning crew'); await press('Yes, leave Morning crew'); await waitFor(async () => expect((await board()).coaching.with).toHaveLength(0));
    function loose(form: string, name: string) { const i = screen.getByRole('form', { name: form }).querySelector(`[name="${name}"]`)!; return { getByLabelText: (() => i) as never }; }
  });
  it('starts a club, finds one, counts in and shows no totals until enough have', async () => {
    await start(); await show({ room: 'club' }); await press('Start a club'); type('Name', 'River runners', slip('Start a club')); fireEvent.click(slip('Start a club').getByRole('checkbox')); await send('Start a club'); await waitFor(async () => expect((await board()).clubs.mine).toHaveLength(1)); fireEvent.click(screen.getByLabelText('Count my training in the totals')); await waitFor(async () => expect((await board()).clubs.mine[0].me).toBe(true)); expect(screen.getByText(/nobody can be picked out/)).toBeInTheDocument();
    await press('Set a target together'); const f = screen.getByRole('form', { name: 'Set a target together' }); fireEvent.change(f.querySelector('[name="target"]')!, { target: { value: '50' } }); fireEvent.change(f.querySelector('[name="to"]')!, { target: { value: plus(20) } }); await send('Set a target together'); await waitFor(async () => expect((await board()).clubs.mine[0].goals).toHaveLength(1)); cleanup();
    h.who = 'bo'; await start({ name: 'Bo' }); await show({ room: 'club' }); type('Or find an open one', 'river'); await flush(async () => { fireEvent.submit(screen.getByRole('search')); }); await screen.findByText('River runners'); await press('Join', { getByRole: ((_r: string) => screen.getAllByRole('button', { name: 'Join' }).at(-1)!) as never }); await waitFor(async () => expect((await board()).clubs.mine).toHaveLength(1));
  });
  it('keeps what was written on the old coach screens', async () => {
    h.old = [{ id: 'o1', title: 'Client A', data: { goal: '5k', list: [1] } }]; await start(); await show({ room: 'coach' }); await press('See them'); expect(screen.getByText('goal: 5k')).toBeInTheDocument(); await press('Download them all'); expect(saved).toHaveLength(1); await press('Delete Client A'); await press('Yes, delete Client A'); expect(h.remove).toHaveBeenCalledWith('o1');
  });
});

describe('outside the room', () => {
  const share = async () => { await start(); const { routine } = await must<{ routine: { id: string } }>('floor-routine-save', { name: 'Leg day', lifts: [{ ex: SQUAT, sets: 3, lo: 5, hi: 5, rest: 180 }] }); await must('floor-share', { routineId: routine.id, by: 'Ana' }); const slug = (await board()).shared[routine.id].link.split('/').at(-1)!; return { slug, w: (await ask('floor-workout-page', { slug }, null)).result!.workout as never }; };
  it('shows a shared workout, and says when there is none', async () => {
    const { slug, w } = await share(); render(<SharedWorkout slug={slug} w={w} />); expect(screen.getByRole('heading', { level: 1, name: 'Leg day' })).toBeInTheDocument(); expect(screen.getByRole('link', { name: 'Use this workout' })).toHaveAttribute('href', `/lenses/fitness?room=lift&take=${slug}`); cleanup(); render(<SharedWorkout slug="x" w={null} />); expect(screen.getByRole('alert')).toHaveTextContent('isn’t shared any more'); cleanup(); render(<SharedWorkout slug="x" w={undefined} />); fireEvent.click(button('Try again')); expect(h.refresh).toHaveBeenCalled();
  });
  it('gives a copy to an account, and one to try to a visitor', async () => {
    const { slug } = await share(); h.who = 'bo'; await start({ name: 'Bo' }); await show({ room: 'lift', take: slug }); await waitFor(async () => expect((await board()).routines[0]?.name).toBe('Leg day')); cleanup();
    h.guest = true; h.who = null; await show({ room: 'lift', take: slug }); expect(await screen.findByRole('button', { name: 'Start Leg day' }, { timeout: 15_000 })).toBeEnabled();
  }, 40_000);
  it('gives other apps the week', async () => {
    await start(); await must('floor-activity-save', { kind: 'run', distance: 5, secs: 1500 }); h.offline = true; render(<TrainingWeek />); await screen.findByRole('alert'); h.offline = false; await press('Try again'); expect(await screen.findByText('5 km')).toBeInTheDocument();
  });
});

describe('the sums and the files', () => {
  it('loads the bar with plates that are there', () => {
    const p = gymPlates('kg'), r = loadBar(100, 20, p)!; expect(r.on.total).toBe(100); expect(r.on.side.reduce((a, b) => a + b, 0)).toBe(40); expect(sideText(r.on.side)).toBe('2 × 20'); expect(loadBar(61.3, 20, p)!.on.exact).toBe(false); expect(warmups(100, 20, p).every((x) => x.weight < 100)).toBe(true);
  });
  it('says numbers the way people do', () => { expect([clock(3930), secsOf('28:40'), secsOf('no'), far(1.609344, 'mi'), speed({ kind: 'run', km: 5, secs: 1500 }, 'km'), saySet({ kg: 0, reps: 8, secs: 0 }, 'body', 'kg')]).toEqual(['1:05:30', 1720, null, '1 mi', expect.stringContaining('5:00'), expect.stringContaining('8')]); });
  it('reads a real .fit file and round-trips a GPX', async () => {
    const raw = readFileSync('tests/fixtures/fitness/Activity.fit'), a = await readActivityFile(file('Activity.fit', raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length) as ArrayBuffer)); expect(a.points.length).toBeGreaterThan(10); const b = await readActivityFile(file('x.gpx', gpx(20))); expect(b.points).toHaveLength(20); await expect(readActivityFile(file('x.fit', 'nope'))).rejects.toThrow(/\.fit/);
  });
  it('reads Hevy, daily sheets and Apple Health', async () => {
    const s = readSessions('"title","start_time","end_time","description","exercise_title","superset_id","exercise_notes","set_index","set_type","weight_kg","reps","distance_km","duration_seconds","rpe"\n"Pull","5 Jan 2026, 07:00","5 Jan 2026, 08:00","","Plank","","","0","normal","","","","60",""\n'); expect(s).toMatchObject({ from: 'Hevy', unit: 'kg' }); expect(s.sessions[0].lifts[0].sets[0].secs).toBe(60);
    expect(readDailyCsv('Date,Weight (lb)\n2026-05-20,176\n', 'kg')[0].value).toBeCloseTo(79.8, 0); expect(() => readDailyCsv('a,b\n1,2', 'kg')).toThrow(/date column/);
    const x = '<HealthData><Record type="HKQuantityTypeIdentifierBodyMass" unit="kg" startDate="2026-05-20 07:00:00 +0100" endDate="2026-05-20 07:00:00 +0100" value="80"/></HealthData>', f = file('export.xml', x); f.stream = (() => new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(x)); c.close(); } })) as never; expect(await readAppleHealth(f)).toMatchObject([{ kind: 'weight', day: '2026-05-20', value: 80 }]);
    expect(setsCsv({ sessions: [] } as never)).toContain('Weight (kg)');
  });
});
