// The Calc Pad: a blank sheet states nothing, the worst check leads, a changed
// sheet stops showing its old answer, and every refusal lands beside its field.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => ({ calls: [] as [string, string, Record<string, unknown>][], refuse: null as null | { error: string; field: string }, saved: null as unknown, saveOk: true, verdict: 'FAIL' }));
const check = (id: string, label: string, eta: number) => ({ id, label, clause: 'AISC 360', demand: eta * 1e6, capacity: 1e6, unit: 'moment', eta, pass: eta <= 1, note: 'Limited by side buckling', values: {} });
const RESULT = {
  governing: 'shear', basis: 'AISC 360-16, allowable strength (ASD)', checks: [check('bending', 'Bending', 0.2), check('shear', 'Shear in the web', 1.4)], notChecked: ['Vibration, fatigue and seismic'],
  inputs: { shape: 'W12x26', dims: { height: 310, flangeWidth: 165, flangeThickness: 9.7, webThickness: 5.8 }, spanMm: 6000, support: 'simply-supported', material: 'steel-a992', pointKn: 50, spreadKnM: 0, braceMm: null, axialKn: 0, K: null },
  section: { A: 1, Ix: 1, Iy: 1, Sx: 1, Zx: 1, rx: 1, ry: 1, J: 1, kgPerM: 38 }, material: { id: 'steel-a992', label: 'ASTM A992', E: 200000, Fy: 345 },
  loads: { selfKnM: 0.38, M: 7.5e7, V: 25000, deflection: 12, stress: 140 }, diagram: [{ x: 0, M: 0, V: 25000, d: 0 }, { x: 3000, M: 7.5e7, V: 0, d: 12 }, { x: 6000, M: 0, V: -25000, d: 0 }], solver: { stress: 140, deflection: 12, differencePct: 0.01, agrees: true },
};
vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (spec: { domain: string; name: string; input: Record<string, unknown> }) => {
    h.calls.push([spec.domain, spec.name, spec.input]);
    const ok = (result: unknown) => ({ data: { ok: true, error: null, result } });
    if (spec.name === 'materialLibrary') return ok({ materials: [{ id: 'steel-a992', label: 'ASTM A992', category: 'metal', yield: 345 }, { id: 'concrete-30mpa', label: 'Concrete', category: 'ceramic', yield: 30 }] });
    if (spec.name === 'padShapes') return ok({ shapes: [{ id: 'W12x26', lbPerFt: 26, height: 310, flangeWidth: 165, flangeThickness: 9.7, webThickness: 5.8 }] });
    if (spec.name === 'workspace-get') return ok({ state: h.saved });
    if (spec.name === 'workspace-save') return h.saveOk ? ok({}) : { data: { ok: false, error: 'full', result: null } };
    if (spec.name === 'padCheck') return h.refuse ? { data: { ok: false, result: null, ...h.refuse } } : ok({ ...RESULT, verdict: h.verdict });
    return ok({});
  }),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/components/engineering/EngineeringPane', () => ({ EngineeringPane: ({ active }: { active: string }) => <div>pane:{active}</div> }));
vi.mock('@/components/engineering/EngineeringFeaProvider', () => ({ useEngineeringFea: () => ({ summary: null, feaResult: null, status: null, model: { nodes: [], members: [], loads: [], supports: [] }, setModel: vi.fn(), feaDisplacements: [], feaMembers: [] }) }));

import { CalcPad } from '@/components/engineering/CalcPad';
import { BLANK, convertFields, fieldFor, toCsv, toRequest } from '@/components/engineering/pad/sheet';
import { show } from '@/components/engineering/pad/units';

const sent = (name: string) => h.calls.filter((c) => c[1] === name).at(-1)?.[2];
const open = async () => { render(<CalcPad />); await screen.findByRole('option', { name: 'ASTM A992' }); };
const press = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }));
beforeEach(() => { Object.assign(h, { calls: [], refuse: null, saved: null, saveOk: true, verdict: 'FAIL' }); window.history.replaceState(null, '', '/lenses/engineering'); });

describe('the sheet', () => {
  it('starts blank, says what it is not, and has every room', async () => {
    await open();
    expect(screen.getByText('Not run yet')).toBeTruthy();
    expect(screen.getByText(/No hidden defaults/)).toBeTruthy();
    expect(screen.getByText(/Not checked or sealed by a licensed engineer/)).toBeTruthy();
    expect((screen.getByLabelText('Span') as HTMLInputElement).value).toBe('');
    expect(screen.queryByRole('option', { name: 'Concrete' })).toBeNull();
    for (const room of ['Pad', 'Frames', 'Calcs', 'Tolerance', 'Robots', 'BOM']) expect(screen.getByRole('tab', { name: room })).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Calcs' }));
    expect(screen.getByText('pane:calcs')).toBeTruthy();
    expect(window.location.search).toBe('?room=calcs');
  });

  it('leads with the failing check, then stops standing behind it once the sheet changes', async () => {
    await open();
    press(/Try it with an example/); press(/Run check/);
    expect(await screen.findByText('140% used')).toBeTruthy();
    expect(screen.getByText('Fail', { exact: false, selector: 'p' })).toBeTruthy();
    expect(sent('padCheck')).toMatchObject({ shape: 'W21x44', spanMm: 8000, braceMm: 2000, pointKn: 40, spreadKnM: 12 });
    fireEvent.change(screen.getByLabelText('Span'), { target: { value: '12' } });
    expect(screen.getByText('Out of date')).toBeTruthy();
    expect(screen.queryByText('140% used')).toBeNull();
    expect((screen.getByRole('button', { name: 'Add to parts' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Span'), { target: { value: '8' } });
    expect(screen.getByText('140% used')).toBeTruthy();
  });

  it('puts a refusal beside its field and shows no answer', async () => {
    h.refuse = { error: 'An axial load needs a K factor.', field: 'K' };
    await open();
    fireEvent.change(screen.getByLabelText('Squeezing end to end'), { target: { value: '100' } });
    press(/Run check/);
    expect(await screen.findByText('An axial load needs a K factor.')).toBeTruthy();
    expect(screen.getByLabelText('K factor').getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('Not run yet')).toBeTruthy();
  });

  it('a yield check alone never reads as a pass', async () => {
    h.verdict = 'YIELD_ONLY';
    await open();
    press(/Run check/);
    expect(await screen.findByText(/This is not a pass/)).toBeTruthy();
  });

  it('reopens saved sheets, and says so when saving fails', async () => {
    h.saved = { system: 'us', sheets: [{ id: 'a', f: { name: 'Mezzanine', span: '20' } }] };
    h.saveOk = false;
    await open();
    expect((await screen.findByLabelText('Name of this sheet') as HTMLInputElement).value).toBe('Mezzanine');
    expect((screen.getByLabelText('Span') as HTMLInputElement).value).toBe('20');
    fireEvent.change(screen.getByLabelText('Span'), { target: { value: '22' } });
    await waitFor(() => expect(screen.getByText('Not saved')).toBeTruthy(), { timeout: 3000 });
  });

  it('names the saved sheet it opened and offers a clean one, so saved values never mix with new ones', async () => {
    h.saved = { system: 'si', sheets: [{ id: 'a', f: { name: 'Shop beam', span: '6', axial: '800' } }] };
    await open();
    expect(await screen.findByText(/Opened your saved sheet “Shop beam”/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Start a clean sheet' }));
    expect((screen.getByLabelText('Span') as HTMLInputElement).value).toBe('');
    expect(screen.queryByText(/Opened your saved sheet/)).toBeNull();
  });

  it('keeps the inputs locked until the saved pad has opened', async () => {
    let release: (v: unknown) => void = () => {};
    const { lensRun } = await import('@/lib/api/client');
    const real = (lensRun as unknown as { getMockImplementation: () => (s: unknown) => unknown }).getMockImplementation();
    vi.mocked(lensRun).mockImplementation(async (spec: { name: string }) => (spec.name === 'workspace-get'
      ? new Promise((r) => { release = r; })
      : real(spec)) as never);
    render(<CalcPad />);
    expect(await screen.findByText('Opening your saved sheets…')).toBeTruthy();
    expect(screen.getByLabelText('Span').matches(':disabled')).toBe(true);
    release({ data: { ok: true, error: null, result: { state: null } } });
    await waitFor(() => expect(screen.getByLabelText('Span').matches(':disabled')).toBe(false));
    vi.mocked(lensRun).mockImplementation(real as never);
  });
});

describe('units and exports', () => {
  it('sends the same beam in either system, and comes back to what was typed', () => {
    const f = { ...BLANK, span: '8', point: '40', spread: '12', height: '310' };
    const us = convertFields(f, 'si', 'us');
    expect(Number(us.span)).toBeCloseTo(26.247, 3);
    expect(convertFields(us, 'us', 'si')).toEqual(f);
    const a = toRequest(f, 'si') as Record<string, number>, b = toRequest(us, 'us') as Record<string, number>;
    for (const k of Object.keys(a)) expect(b[k] / a[k]).toBeCloseTo(1, 4);
  });
  it('sends unfinished text as typed so the server can refuse it, and leaves blanks out', () => {
    expect(toRequest({ ...BLANK, span: '6-', boltGrade: 'a325' }, 'si')).toEqual({ spanMm: '6-' });
    expect(fieldFor('spanMm')).toBe('span');
    expect(fieldFor('nonsense')).toBeNull();
  });
  it('keeps a spreadsheet from running what someone typed', () => {
    const csv = toCsv({ ...BLANK, name: '=HYPERLINK("x")' }, { ...RESULT, verdict: 'FAIL' } as never, 'si', (v, k) => show(v, k, 'si'));
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).toContain('Not checked or sealed by a licensed engineer');
  });
});
