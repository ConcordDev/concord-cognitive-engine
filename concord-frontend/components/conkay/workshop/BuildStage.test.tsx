/// <reference types="@testing-library/jest-dom/vitest" />
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { render } from '@/tests/render-with-queries';

vi.mock('next/dynamic', () => ({ default: () => () => <div data-testid="model" /> }));
vi.mock('@/lib/api/client', () => ({ lensRun: vi.fn(), api: { get: vi.fn(), post: vi.fn() } }));
const webgl = vi.hoisted(() => ({ on: true }));
vi.mock('@/lib/maplibre/webgl', () => ({ hasWebGL2: () => webgl.on }));
import { BuildStage, NothingToMake, useBuildTable } from './BuildStage';
import type { WorkshopController } from './useWorkshopController';

const RESULT = {
  jobId: 'j1', elapsedMs: 3, maxStressMPa: 101.2, maxDeflectionMm: 0.42, safetyFactor: 3.41, utilization: 0.29, pass: true, warnings: [], utilizationByMember: [],
  dims: { length: 1200, height: 300, flangeWidth: 150, flangeThickness: 15, webThickness: 9 }, support: 'cantilever', loadN: 1000, loadNode: 'N4',
  material: { id: 'steel', label: 'Steel', E: 200000, yield: 345 }, section: { areaMm2: 7000, IxMm4: 1e8, IyMm4: 1e7 },
  handCheck: { maxStressMPa: 101.2, maxDeflectionMm: 0.42, stressError: 0, deflectionError: 0, agrees: true, tolerance: 0.02 },
  analysisReceipt: { solver: 'beam-frame-fea', inputHash: 'abcdef0123456789', units: 'SI', assumptions: [], outOfScope: [] },
};
const run = (n: number, verdict: string, detail: string) => ({ n, verdict, detail, label: `web ${n}` });
let c: Record<string, unknown> & { ws: Record<string, unknown> };

beforeEach(() => {
  webgl.on = true;
  c = {
    inputs: { name: 'Shelf beam', dims: { length: 1200, height: 300, flangeWidth: 150, flangeThickness: 15, webThickness: 9 }, support: 'cantilever', loadN: 1000, materialId: 'steel' },
    setInputs: vi.fn(), materials: [], result: RESULT, ws: { stale: false, fresh: false, error: null, notice: null, partId: 'p1', startBeam: vi.fn() }, status: 'solved', busy: false,
    design: null, viewMesh: null, build: null, blank: false, liveBuild: null, table: { kind: 'study' }, runs: [], view: 'iso', display: 'stress', showDims: true, utilization: [{ id: 'M1', utilization: 0.29 }],
    paramRef: { current: null }, saveTouched: { current: false }, saveOpen: false, saveName: 'Shelf beam', keeping: false, guest: false, router: { push: vi.fn() }, buildBusy: false, buildError: null, selectedPart: null,
  };
  for (const f of ['setView', 'setDisplay', 'setShowDims', 'openSave', 'setSaveName', 'setSaveOpen', 'setBusy', 'setBuild', 'setViewMesh', 'setSelectedPart', 'setBlank', 'send', 'keep', 'setDesign', 'editBuild', 'sizeBuild', 'checkUncertainty', 'showBuild']) c[f] = vi.fn();
  c.persistModel = vi.fn(async () => ({ id: 'p1' }));
});

function Table({ phone = false }: { phone?: boolean }) {
  const k = c as unknown as WorkshopController;
  const t = useBuildTable(k, 'build' as never, phone, vi.fn());
  return <><p data-testid="summary">{t.summary.text}</p><BuildStage c={k} t={t} phone={phone} onPickPart={vi.fn()} onDimFocus={vi.fn()} /><aside>{phone ? t.tabs.map((x) => <div key={x.id}>{x.content}</div>) : t.panel}</aside></>;
}
const summary = () => screen.getByTestId('summary').textContent;

describe('BuildStage', () => {
  it('says the solved verdict, and stops saying it once something changed', () => {
    const { rerender } = render(<Table />);
    expect(summary()).toBe('Passes · SF 3.41 · 101.2 MPa · δ 0.42 mm');
    c.result = { ...RESULT, safetyCheck: { stated: true, pass: false } };
    rerender(<Table />);
    expect(summary()).toMatch(/^Fails/); // the person's own required safety factor decides
    c.ws = { ...c.ws, stale: true };
    rerender(<Table />);
    expect(summary()).toBe('Changed since the last solve: run it again');
  });

  it('switches the view and the display, and hides sizes', () => {
    render(<Table />);
    const other = screen.getAllByRole('radio').filter((r) => r.getAttribute('aria-checked') === 'false');
    other.forEach((r) => fireEvent.click(r));
    expect(c.setView).toHaveBeenCalled();
    expect(c.setDisplay).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Hide dimensions' }));
    expect((c.setShowDims as ReturnType<typeof vi.fn>).mock.calls[0][0](true)).toBe(false);
    fireEvent.change(screen.getByLabelText('Study name'), { target: { value: 'Long shelf' } });
    expect(c.setInputs).toHaveBeenCalledWith(expect.objectContaining({ name: 'Long shelf' }));
  });

  it('saves in place or as a copy, and stays open when saving fails', async () => {
    c.saveOpen = true;
    render(<Table />);
    fireEvent.change(screen.getByLabelText('Model name'), { target: { value: 'Shelf 2' } });
    expect(c.setSaveName).toHaveBeenCalledWith('Shelf 2');
    fireEvent.click(screen.getByRole('button', { name: 'Save (update in place)' }));
    await waitFor(() => expect(c.setSaveOpen).toHaveBeenCalledWith(false));
    expect(c.persistModel).toHaveBeenCalledWith('Shelf beam');
    (c.setSaveOpen as ReturnType<typeof vi.fn>).mockClear();
    c.persistModel = vi.fn(async () => ({ error: 'no' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save as copy' }));
    await waitFor(() => expect(c.setBusy).toHaveBeenLastCalledWith(false));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(c.setSaveOpen).toHaveBeenCalledWith(false);
  });

  it('compares two runs', () => {
    c.runs = [run(1, 'FAIL', 'SF 0.80'), run(2, 'PASS', 'SF 1.60'), run(3, 'PASS', 'SF 2.10')];
    render(<Table />);
    for (const n of ['001', '002', '003']) fireEvent.click(screen.getByRole('button', { name: new RegExp(`Run ${n}`) }));
    expect(screen.getByText('#2 PASS: SF 1.60 → #3 PASS: SF 2.10')).toBeInTheDocument(); // the last two picked
    fireEvent.click(screen.getByRole('button', { name: /Run 003/ }));
    expect(screen.queryByText(/→/)).toBeNull();
  });

  it('a build in progress says which real stage it is in', () => {
    c.viewMesh = { title: 'cart', positions: Array(9).fill(0), indices: [0, 1, 2], partList: [{ name: 'deck', size_mm: { x: 600.04, y: 400, z: 18 } }, { name: 'handle', size_mm: '900 mm' }, { name: 'bolt' }] };
    const stage = (live: object) => { c.liveBuild = live; const r = render(<Table />); const text = screen.getByTestId('live-build-strip').textContent; r.unmount(); return text; };
    expect(stage({ stage: 'planning' })).toBe('Kay is planning the parts…');
    expect(stage({ stage: 'planned', parts: 1, name: 'cart' })).toBe('Planned 1 part for cart. Opening the model…');
    expect(stage({ stage: 'shape', parts: 3 })).toBe('Checking 3 parts with the solvers…');
    expect(stage({ stage: 'solid' })).toMatch(/real solids/);
    expect(stage({ stage: 'repair', issues: 2, round: 2 })).toBe('Fixing 2 problems the solvers found (try 2)…');
    expect(stage({ stage: 'checked', partStatus: { a: 'pass', b: 'fail', c: 'unchecked' } })).toBe('Checked: 1 pass · 1 fail · 1 not checked');
    c.liveBuild = null;
    render(<Table />);
    expect(screen.getByText('600 × 400 × 18 mm')).toBeInTheDocument();
    expect(screen.getByText(/no solver has checked it/)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('viewport-back'));
    expect(c.setViewMesh).toHaveBeenCalledWith(null);
  });

  it('an empty table asks for a design, on a phone too', () => {
    c.blank = true; c.result = null;
    render(<Table phone />);
    expect(summary()).toBe('Nothing here yet: tell Kay what to build');
    expect(screen.getByTestId('viewport-blank')).toBeInTheDocument();
  });

  it('Make with nothing to make says where to go', () => {
    const work = vi.fn(), duct = vi.fn();
    render(<NothingToMake onWork={work} onDuct={duct} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open my work' }));
    fireEvent.click(screen.getByRole('button', { name: 'Lay out sheet-metal duct' }));
    expect([work.mock.calls.length, duct.mock.calls.length]).toEqual([1, 1]);
  });

  it('with WebGL off, the table says so in place of the 3D model and the verdict and checks stay', async () => {
    webgl.on = false;
    render(<Table />);
    const note = await screen.findByTestId('stage-no-webgl');
    expect(note).toHaveTextContent('needs WebGL');
    expect(screen.queryByTestId('model')).toBeNull();
    expect(summary()).toBe('Passes · SF 3.41 · 101.2 MPa · δ 0.42 mm');
  });

  it('with WebGL on, the 3D model draws', async () => {
    render(<Table />);
    expect(await screen.findByTestId('model')).toBeInTheDocument();
    expect(screen.queryByTestId('stage-no-webgl')).toBeNull();
  });
});
