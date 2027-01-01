/**
 * From scratch: the surface unpacks, joints move pieces, print files are right,
 * and every state on screen says what the server said.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { fileName, placeOf, stlOf, unpack, type Joint, type PackedPiece } from '@/components/conkay/workshop/sculpt/solid';

const api = vi.hoisted(() => ({ lensRun: vi.fn(), stage: vi.fn() }));
vi.mock('@/lib/api/client', async (importOriginal) => ({ ...(await importOriginal<object>()), lensRun: api.lensRun }));
vi.mock('@/components/conkay/workshop/sculpt/SculptStage', () => ({ default: (p: unknown) => { api.stage(p); return <div data-testid="stage" />; } }));
import { SculptPanel } from '@/components/conkay/workshop/sculpt/SculptPanel';

const b64 = (v: ArrayBufferView) => Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString('base64');
// A tetrahedron 10 mm on its short edges, its low corner at z = 5.
const TET: PackedPiece = { name: 'Body', colour: '#ff8800', lo: [0, 0, 5], hi: [10, 10, 15], wide: false, corners: b64(Uint16Array.from([0, 0, 0, 65535, 0, 0, 0, 65535, 0, 0, 0, 65535])), faces: b64(Uint16Array.from([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3])) };
const LID = { ...TET, name: 'Lid' };
const BEND: Joint = { name: 'bend', kind: 'hinge', from: -45, to: 90, moves: [{ piece: 'Lid', axis: [0, 0, 2], at: [10, 0, 0], ratio: 1 }] };
const at = (m: number[], [x, y, z]: number[]) => [0, 1, 2].map((r) => m[4 * r] * x + m[4 * r + 1] * y + m[4 * r + 2] * z + m[4 * r + 3]);

describe('a solid', () => {
  it('unpacks to the corners and faces the server packed', () => {
    const s = unpack(TET); expect([...s.positions]).toEqual([0, 0, 5, 10, 0, 5, 0, 10, 5, 0, 0, 15]); expect([...s.indices]).toEqual([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]);
    expect([...unpack({ ...TET, wide: true, faces: b64(Uint32Array.from([0, 2, 1])) }).indices]).toEqual([0, 2, 1]);
  });
  it('turns about the pivot, slides along the axis, and an earlier joint carries a later one', () => {
    const turned = at(placeOf('Lid', [BEND], { bend: 90 }), [20, 0, 3]); [10, 10, 3].forEach((v, i) => expect(turned[i]).toBeCloseTo(v, 9));
    expect(at(placeOf('Body', [BEND], { bend: 90 }), [20, 0, 3])).toEqual([20, 0, 3]);
    const slide: Joint = { name: 'out', kind: 'slide', from: 0, to: 30, moves: [{ piece: 'Lid', axis: [3, 0, 0], at: [0, 0, 0], ratio: -1 }] };
    expect(at(placeOf('Lid', [slide], { out: 7 }), [1, 2, 3])).toEqual([-6, 2, 3]);
    const both = at(placeOf('Lid', [BEND, slide], { bend: 90, out: 5 }), [20, 0, 0]); [10, 5, 0].forEach((v, i) => expect(both[i]).toBeCloseTo(v, 9));
  });
  it('writes a binary STL that sits on the bed with outward normals', () => {
    const out = stlOf(unpack(TET)), v = new DataView(out.buffer); expect(out.length).toBe(84 + 4 * 50); expect(v.getUint32(80, true)).toBe(4);
    const zs: number[] = []; for (let t = 0; t < 4; t += 1) for (let c = 0; c < 3; c += 1) zs.push(v.getFloat32(84 + t * 50 + 12 + c * 12 + 8, true)); expect(Math.min(...zs)).toBe(0); expect(Math.max(...zs)).toBe(10);
    expect([0, 1, 2].map((k) => v.getFloat32(84 + k * 4, true) + 0)).toEqual([0, 0, -1]);
  });
  it('names files plainly', () => { expect(fileName('My Lamp (big)!')).toBe('my-lamp-big'); expect(fileName('***')).toBe('piece'); });
});

const shape = (over: object = {}) => ({ id: 's1', title: 'Lidded box', asked: 'a box', status: 'ready', step: '', message: '', versions: 0, design: { title: 'Lidded box', about: 'Keeps things.', material: 'petg' }, joints: [BEND], pieces: [TET, LID],
  facts: { grams: 1234, size: [10, 120.4, 15], pieces: [{ name: 'Body', size: [10, 10, 10], grams: 600, thinnest: 2 }, { name: 'Lid', size: [10, 10, 10], grams: 634, thinnest: 2 }] }, faults: [], notes: ['Hinges moved to where their pieces meet: bend by 3 mm'], checked: ['each piece is one closed solid'], notChecked: ['how strong it is'], ...over });
const row = (over: object = {}) => ({ id: 's1', title: 'Lidded box', asked: 'a box', status: 'ready', message: '', updatedAt: 1, faults: 0, made: true, ...over });
const EXAMPLES = [{ id: 'phone-stand', title: 'Phone stand', about: 'Holds a phone' }, { id: 'gripper', title: 'Two-finger gripper', about: 'Grips' }];
type Answer = object | ((input: Record<string, string>) => object);
let answers: Record<string, Answer>;
const calls = (name: string) => api.lensRun.mock.calls.map((c) => c[0]).filter((c) => c.action === `sculpt.${name}`).map((c) => c.input);
const no = (message: string, error = 'x') => ({ ok: false, error, message }), yes = (result: object) => ({ ok: true, result });

beforeEach(() => {
  api.stage.mockClear(); answers = { list: yes({ sculpts: [row()] }), examples: yes({ examples: EXAMPLES }), get: yes({ sculpt: shape() }), example: (i) => yes({ sculpt: shape({ id: null, example: i.id, title: 'Gripper', design: { title: 'Gripper', about: '', material: 'pla' } }) }) };
  api.lensRun.mockReset(); api.lensRun.mockImplementation(async ({ action, input }: { action: string; input: Record<string, string> }) => { const a = answers[action.replace('sculpt.', '')]; return { data: typeof a === 'function' ? a(input) : a ?? no('no answer') }; });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });
const lastStage = () => api.stage.mock.calls.at(-1)![0];

describe('the From scratch screen', () => {
  it('opens the newest one made, with its size, weight, notes and what was not checked', async () => {
    render(<SculptPanel />); const facts = await screen.findByTestId('sculpt-facts');
    expect(within(facts).getByText('10 × 120 × 15 mm, 1.2 kg in solid PETG')).toBeTruthy(); expect(within(facts).getByText('Passed every check that was run')).toBeTruthy(); expect(within(facts).getByText(/Hinges moved/)).toBeTruthy(); expect(within(facts).getByText('Not checked: how strong it is.')).toBeTruthy(); expect(calls('get')).toEqual([{ id: 's1' }]);
  });
  it('shows an example when nothing has been made, and names faults instead of claiming a pass', async () => {
    answers.list = yes({ sculpts: [] }); answers.example = yes({ sculpt: shape({ id: null, example: 'gripper', faults: ['Lid: it is 2 separate lumps'] }) });
    render(<SculptPanel />); expect(await screen.findByText('Lid: it is 2 separate lumps.')).toBeTruthy(); expect(screen.queryByText(/Passed every check/)).toBeNull(); expect(calls('example')).toEqual([{ id: 'gripper' }]); expect(screen.queryByLabelText('Change it')).toBeNull();
  });
  it('moves a joint, takes it apart and shows one piece', async () => {
    render(<SculptPanel />); await screen.findByTestId('stage');
    fireEvent.change(screen.getByRole('slider', { name: /bend/ }), { target: { value: '45' } }); fireEvent.change(screen.getByRole('slider', { name: /Take apart/ }), { target: { value: '50' } }); fireEvent.click(screen.getByRole('button', { name: /^Lid\b/ }));
    await waitFor(() => expect(lastStage()).toMatchObject({ at: { bend: expect.closeTo(45, 0) }, apart: 0.5, only: 'Lid' })); fireEvent.click(screen.getByRole('button', { name: /^Lid\b/ })); await waitFor(() => expect(lastStage().only).toBeNull());
  });
  it('makes one: says each step as it happens, keeps asking when an answer is missed, then shows it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true }); answers.list = yes({ sculpts: [] }); answers.make = yes({ id: 's9' }); answers.get = yes({ sculpt: shape({ id: 's9', status: 'working', step: 'Making it solid and checking it', design: null, pieces: [] }) });
    render(<SculptPanel />); await screen.findByTestId('sculpt-facts'); fireEvent.change(screen.getByLabelText('Make something new'), { target: { value: 'a lidded box' } }); fireEvent.click(screen.getByRole('button', { name: 'Make it' }));
    expect(await screen.findByText('Starting')).toBeTruthy(); expect(calls('make')).toEqual([{ words: 'a lidded box' }]); await act(() => vi.advanceTimersByTimeAsync(2100)); expect(await screen.findByText('Making it solid and checking it')).toBeTruthy(); expect((screen.getByRole('button', { name: 'Make it' }) as HTMLButtonElement).disabled).toBe(true);
    answers.get = no('offline'); await act(() => vi.advanceTimersByTimeAsync(2100)); expect(await screen.findByText(/Still trying/)).toBeTruthy();
    answers.get = yes({ sculpt: shape({ id: 's9', title: 'Lidded box' }) }); await act(() => vi.advanceTimersByTimeAsync(2100)); expect(await screen.findByRole('heading', { name: 'Lidded box' })).toBeTruthy();
  });
  it('a refused request says why and keeps the words', async () => {
    answers.make = no('ConKay is still on your last one. It can do one at a time.', 'already_working'); render(<SculptPanel />); await screen.findByTestId('sculpt-facts'); const box = screen.getByLabelText('Make something new') as HTMLTextAreaElement; fireEvent.change(box, { target: { value: 'a hook' } }); fireEvent.click(screen.getByRole('button', { name: 'Make it' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/still on your last one/); expect(box.value).toBe('a hook');
  });
  it('changes it, and a change that fails says the shape is as it was', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true }); answers.change = yes({ id: 's1' }); render(<SculptPanel />); await screen.findByTestId('sculpt-facts'); fireEvent.change(screen.getByLabelText('Change it'), { target: { value: 'wider' } }); answers.get = yes({ sculpt: shape({ message: 'Designing it took too long, so nothing was made.' }) }); fireEvent.click(screen.getByRole('button', { name: 'Change it' }));
    await waitFor(() => expect(calls('change')).toEqual([{ id: 's1', words: 'wider' }])); await act(() => vi.advanceTimersByTimeAsync(2100)); expect(await screen.findByText(/took too long, so nothing was made\. The shape is as it was\./)).toBeTruthy();
  });
  it('undoes the last change, and removes only after asking', async () => {
    answers.get = yes({ sculpt: shape({ versions: 1 }) }); answers.undo = yes({ id: 's1' }); answers.remove = yes({ removed: 's1' }); render(<SculptPanel />); fireEvent.click(await screen.findByRole('button', { name: /Undo last change/ })); await waitFor(() => expect(calls('undo')).toEqual([{ id: 's1' }])); await waitFor(() => expect(calls('get')).toHaveLength(2));
    const bin = await screen.findByRole('button', { name: 'Remove Lidded box' }); await waitFor(() => expect((screen.getByRole('button', { name: /Undo last change/ }) as HTMLButtonElement).disabled).toBe(false)); fireEvent.click(bin); expect(calls('remove')).toEqual([]); answers.list = yes({ sculpts: [] }); fireEvent.click(screen.getByRole('button', { name: 'Remove for good' })); await waitFor(() => expect(calls('remove')).toEqual([{ id: 's1' }])); expect(await screen.findByText(/Say what you want made/)).toBeTruthy();
  });
  it('says what is wrong in the saved list, and when the list itself cannot be read', async () => {
    answers.list = yes({ sculpts: [row({ faults: 2 }), row({ id: 's2', title: null, asked: 'a castle', status: 'failed', made: false, message: 'Try describing it more simply.' }), row({ id: 's3', title: 'Hook' })] }); render(<SculptPanel />); expect(await screen.findByText('2 still wrong')).toBeTruthy(); expect(screen.getByText('Try describing it more simply.')).toBeTruthy(); expect(screen.getByText('Passed its checks')).toBeTruthy();
    cleanup(); answers.list = no('The server is restarting.'); render(<SculptPanel />); expect(await screen.findByText(/Your shapes couldn’t be loaded: The server is restarting\./)).toBeTruthy();
  });
  it('downloads one print file for one piece, and a zip for more', async () => {
    const names: string[] = [], click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); }); vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }));
    render(<SculptPanel />); fireEvent.click(await screen.findByRole('button', { name: 'Download 2 print files' })); await waitFor(() => expect(names).toEqual(['lidded-box.zip'])); cleanup(); answers.get = yes({ sculpt: shape({ pieces: [TET], joints: [] }) }); render(<SculptPanel />); fireEvent.click(await screen.findByRole('button', { name: 'Download print file' })); await waitFor(() => expect(names).toEqual(['lidded-box.zip', 'lidded-box.stl'])); click.mockRestore();
  });
  it('a guest sees examples from the no-login routes, and is asked to sign up to make one', async () => {
    const asked: string[] = []; vi.stubGlobal('fetch', vi.fn(async (u: string) => { asked.push(u); return { status: 200, json: async () => (u.endsWith('/sculpts') ? yes({ examples: EXAMPLES }) : yes({ sculpt: shape({ id: null, example: 'gripper' }) })) }; }));
    render(<SculptPanel guest />); await screen.findByTestId('sculpt-facts'); expect(asked).toEqual(['/api/conkay/demo/sculpts', '/api/conkay/demo/sculpts/gripper']); expect(api.lensRun).not.toHaveBeenCalled(); expect(screen.getByRole('link', { name: 'Sign up free' })).toBeTruthy(); expect(screen.queryByRole('button', { name: 'Make it' })).toBeNull();
    cleanup(); vi.stubGlobal('fetch', vi.fn(async () => ({ status: 500, json: async () => ({ ok: false, error: 'stack trace' }) }))); render(<SculptPanel guest />); expect((await screen.findByRole('alert')).textContent).toBe('The examples could not be loaded. Try again.');
  });
});
