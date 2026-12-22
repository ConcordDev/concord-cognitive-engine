'use client';

/**
 * Phase 2 bench — optimization/Pareto/UQ, Concordia inhabit manifest +
 * game-load stress, BOM bridge/RFQ, standards packs, education labs.
 * Every button runs the real conkay_design action server-side; example
 * inputs are labelled as examples, results rendered as returned.
 * Honest labels stay visible: game-load is not an engineering verdict,
 * citation-only clauses never PASS, checkout settles nothing money-off.
 */

import { useState } from 'react';
import { Loader2, Play } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { spawnPose, wallsFor, stepPose, insideEnvelope } from '@/lib/conkay/inhabit-camera';
import { dragIntentFromSlider } from '@/lib/conkay/drag-part';

const btnCls = 'inline-flex min-h-[40px] items-center gap-1.5 rounded-md border border-[color:var(--ws-line-strong)] px-3 py-1.5 text-[13px] text-[color:var(--ws-text)] transition-colors hover:bg-[color:var(--ws-arc-soft)] disabled:opacity-50';

const EXAMPLE_IR = { design: { id: 'plate', name: 'ASTM A36 steel plate (example)' },
  nodes: [{ id: 'ASM', kind: 'Assembly', name: 'plate' },
    { id: 'PLATE', kind: 'Part', name: 'plate plate', material: 'steel-a36', props: { axis: 'z' },
      position: { x: 0, y: 0, z: '3.175 mm' },
      geometry: { shape: 'extrude', length: '6.35 mm',
        profile: [['-101.6 mm', '-50.8 mm'], ['101.6 mm', '-50.8 mm'], ['101.6 mm', '50.8 mm'], ['-101.6 mm', '50.8 mm']] } }],
  edges: [{ from: 'ASM', to: 'PLATE', type: 'CONTAINS' }] };
const HUT = { x: 4, y: 3, z: 2.6 };
const HUT_OPENINGS = [{ kind: 'door', widthM: 0.9, heightM: 2.1 }];

const EXAMPLE_STEPS = [
  { id: 'plate', check: 'geometry.plate-mass', material: 'steel-a36', inputs: { length: '200 mm', width: '100 mm', thickness: '10 mm' } },
  { id: 'bend', check: 'structural.plate-bending', material: 'steel-a36', inputs: { load: '2000 N', span: '100 mm', width: '100 mm', thickness: '10 mm' } },
];

type Run = { label: string; body: string } | null;

export function Phase2Panel({ guest = false }: { guest?: boolean }) {
  const [busy, setBusy] = useState('');
  const [run, setRun] = useState<Run>(null);
  const [pose, setPose] = useState(() => spawnPose(HUT));
  const [collided, setCollided] = useState<string[]>([]);
  const [dragMm, setDragMm] = useState(9);
  const move = (forward: number, strafe: number) => {
    const next = stepPose(pose, forward, strafe, wallsFor(HUT, HUT_OPENINGS));
    setPose(next); setCollided(next.collided);
  };
  const go = async (label: string, name: string, params: Record<string, unknown>) => {
    setBusy(label);
    try {
      const { data: r } = (await lensRun('conkay_design', name, params)) as { data: { ok?: boolean; result?: unknown; error?: string | null; message?: string } };
      setRun({ label, body: JSON.stringify(r.ok ? r.result : { error: r.error, message: r.message }, null, 2).slice(0, 6000) });
    } catch (e) {
      setRun({ label, body: e instanceof Error ? e.message : String(e) });
    } finally { setBusy(''); }
  };
  const B = (label: string, name: string, params: Record<string, unknown>) => (
    <button type="button" className={btnCls} disabled={!!busy || guest} onClick={() => void go(label, name, params)}>
      {busy === label ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Play className="h-4 w-4" aria-hidden />} {label}
    </button>
  );
  return (
    <section aria-label="Phase 2 bench" data-testid="phase2-panel" className="ws-table ws-corners min-h-0 flex-1 overflow-y-auto rounded-xl border border-[color:var(--ws-line)] p-3 sm:p-6">
      <h1 className="ws-glow-text text-[22px] font-semibold tracking-[0.18em] text-[color:var(--ws-text)]">PHASE 2 + 3 BENCH</h1>
      <p className="mt-1 max-w-[72ch] text-[13px] text-[color:var(--ws-muted)]">
        Example inputs, real solver runs. Receipts per candidate; Pareto front over feasible candidates only;
        uncertainty as a margin distribution, not a point PASS.
      </p>
      {guest && <p className="mt-2 text-[13px] text-[color:var(--ws-amber)]">Signed-in bench — sign up free to run it.</p>}
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <div className="rounded-lg border border-[color:var(--ws-line)] p-3">
          <h2 className="text-[14px] font-semibold text-[color:var(--ws-text)]">Optimize · Pareto · UQ</h2>
          <p className="mb-2 text-[12px] text-[color:var(--ws-muted)]">Sweep bracket thickness 6–12 mm; objectives mass + margin.</p>
          <div className="flex flex-wrap gap-2">
            {B("Run optimization", "optimize", { steps: EXAMPLE_STEPS,
              vary: [{ step: 'plate', port: 'thickness', values: ['6 mm', '8 mm', '10 mm', '12 mm'] },
                     { step: 'bend', port: 'thickness', values: ['6 mm', '8 mm', '10 mm', '12 mm'] }],
              uq: { distributions: [{ step: 'bend', port: 'load', kind: 'uniform', min: '1500 N', max: '2500 N' }], samples: 200, seed: 7 } })}
          </div>
        </div>
        <div className="rounded-lg border border-[color:var(--ws-line)] p-3">
          <h2 className="text-[14px] font-semibold text-[color:var(--ws-text)]">Standards packs</h2>
          <p className="mb-2 text-[12px] text-[color:var(--ws-muted)]">Unified catalog; citation-only clauses never PASS; edition/jurisdiction pinned in receipt.</p>
          <div className="flex flex-wrap gap-2">
            {B("List packs", "standards.packs", {})}
            {B("Evaluate screening pack", "standards.evaluate", { packId: 'conkay-solver-screening', chainSteps: EXAMPLE_STEPS })}
          </div>
        </div>
        <div className="rounded-lg border border-[color:var(--ws-line)] p-3">
          <h2 className="text-[14px] font-semibold text-[color:var(--ws-text)]">BOM bridge · RFQ</h2>
          <p className="mb-2 text-[12px] text-[color:var(--ws-muted)]">MPN identity, shortage plan, quote-only RFQ. Checkout settles nothing while money is off.</p>
          {B("Plan example BOM", "bom.plan", { sources: [{ kind: 'erp', data: { lines: [
            { partNumber: 'BRK-1', name: 'Bracket', qty: 2, uom: 'ea', unitCostUsd: 10, mpn: 'MPN-1' }] } }], needBy: '2027-02-01' })}
        </div>
        <div className="rounded-lg border border-[color:var(--ws-line)] p-3">
          <h2 className="text-[14px] font-semibold text-[color:var(--ws-text)]">Concordia inhabit</h2>
          <p className="mb-2 text-[12px] text-[color:var(--ws-muted)]">Spawn manifest at true scale; in-world stress is GAME-LOAD, never an engineering verdict. Spawn insert/emit + per-design GLB serving wired; camera preview below. Godot/Unity rigs + interior collision meshes are named hand gaps.</p>
          {B("Build example manifest", "inhabit.manifest", { artifact: {
            designId: 'hut-example', revision: 1, name: 'Hut (example)', envelope: { x: 4, y: 3, z: 2.6 },
            massKg: 900, verdict: { status: 'PASS' }, material: 'wood',
            openings: [{ kind: 'door', widthM: 0.9, heightM: 2.1 }] } })}
        </div>
        <div className="rounded-lg border border-[color:var(--ws-line)] p-3 md:col-span-2">
          <h2 className="text-[14px] font-semibold text-[color:var(--ws-text)]">Education labs</h2>
          <p className="mb-2 text-[12px] text-[color:var(--ws-muted)]">Assignment with locked inputs + required checks; autograde by receipt; certificate carries the receipt digest. Persisted to the durable store (validated hydrate); LMS enrolment join not written.</p>
          {B("Create example assignment", "lab.assignment", { id: 'lab-example', title: 'Bracket lab (example)',
            brief: 'Size the bracket for the locked load.', lockedInputs: { loadN: 2000 },
            requiredChecks: [{ id: 'bend' }], criteria: { minMargin: 0.1, maxMassKg: 5 } })}
        </div>
        <div className="rounded-lg border border-[color:var(--ws-line)] p-3 md:col-span-2">
          <h2 className="text-[14px] font-semibold text-[color:var(--ws-text)]">Phase 3 · engines, CAM, physics screening</h2>
          <p className="mb-2 text-[12px] text-[color:var(--ws-muted)]">Probe-verified engine presence only — absent is NOT_COMPUTED, never faked. Screening G-code is not printer-certified; physics results are screening, labelled.</p>
          <div className="flex flex-wrap gap-2">
            {B("Check engines", "engines.check", {})}
            {B("DFM example", "physics.dfm", { wallThickness: '3 mm', minWall: '2 mm', holes: [{ diameter: '10 mm', edgeDistance: '20 mm' }] })}
            {B("Tolerance example", "physics.tolerance", { contributors: [{ name: 'a', nominal: 10, tol: 0.1 }, { name: 'b', nominal: 5, tol: 0.05 }], spec: { min: 14.9, max: 15.1 }, unit: 'mm' })}
            {B("Nest example", "cam.nest", { sheet: { width: '300 mm', length: '300 mm' }, kerf: '0.2 mm', spacing: '2 mm', parts: [{ ref: 'plate', width: '100 mm', length: '50 mm', qty: 4 }] })}
          </div>
        </div>
        <div className="rounded-lg border border-[color:var(--ws-line)] p-3">
          <h2 className="text-[14px] font-semibold text-[color:var(--ws-text)]">Continuous optimize · linked vary · correlated UQ</h2>
          <p className="mb-2 text-[12px] text-[color:var(--ws-muted)]">Bounded local search (local optimum only, no global claim); plate+bend thickness linked; UQ correlations via Gaussian copula, seeded.</p>
          <div className="flex flex-wrap gap-2">
            {B("Continuous optimize", "optimize.continuous", { steps: EXAMPLE_STEPS,
              vary: [{ step: 'plate', port: 'thickness', min: '4 mm', max: '16 mm', initial: '12 mm',
                links: [{ step: 'bend', port: 'thickness' }] }] })}
            {B("Correlated UQ", "uq", { steps: EXAMPLE_STEPS, samples: 300, seed: 11,
              distributions: [
                { step: 'bend', port: 'load', kind: 'normal', mean: '2000 N', sd: '200 N' },
                { step: 'bend', port: 'thickness', kind: 'normal', mean: '10 mm', sd: '0.3 mm' }],
              correlations: [{ a: 'bend.load', b: 'bend.thickness', rho: 0.8 }] })}
          </div>
        </div>
        <div className="rounded-lg border border-[color:var(--ws-line)] p-3">
          <h2 className="text-[14px] font-semibold text-[color:var(--ws-text)]">True-shape nesting · OCC geometry · durable store</h2>
          <p className="mb-2 text-[12px] text-[color:var(--ws-muted)]">Polygon nesting interlocks concave parts (true gap check); OCC sweep/boolean is probe-verified or NOT_COMPUTED; store counts + hydrate refusals.</p>
          <div className="flex flex-wrap gap-2">
            {B("Nest L-parts", "cam.nest-polygons", { sheet: { width: '140 mm', length: '140 mm' },
              kerf: '0.2 mm', spacing: '1 mm',
              parts: [{ ref: 'L', units: 'mm', qty: 2,
                polygon: [[0, 0], [100, 0], [100, 40], [40, 40], [40, 100], [0, 100]] }] })}
            {B("OCC boolean cut", "geometry.compute", { op: 'boolean', kind: 'cut',
              a: { shape: 'box', dx: 20, dy: 10, dz: 5 },
              b: { shape: 'cylinder', radius: 3, height: 10, at: [10, 5, -2] } })}
            {B("Store status", "store.status", {})}
          </div>
        </div>
        <div className="rounded-lg border border-[color:var(--ws-line)] p-3">
          <h2 className="text-[14px] font-semibold text-[color:var(--ws-text)]">Inhabit camera preview (example hut 4×2.6 m)</h2>
          <p className="mb-2 text-[12px] text-[color:var(--ws-muted)]">
            Envelope+door collision shape, eye 1.62 m. Pose x {pose.x.toFixed(2)} m, z {pose.z.toFixed(2)} m
            {insideEnvelope(pose, HUT) ? ' — inside' : ' — outside'}
            {collided.length ? ` — blocked by ${collided.join(', ')}` : ''}.
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btnCls} onClick={() => move(0.5, 0)}>Step in</button>
            <button type="button" className={btnCls} onClick={() => move(-0.5, 0)}>Step back</button>
            <button type="button" className={btnCls} onClick={() => move(0, -0.5)}>Strafe left</button>
            <button type="button" className={btnCls} onClick={() => move(0, 0.5)}>Strafe right</button>
            <button type="button" className={btnCls} onClick={() => { setPose(spawnPose(HUT)); setCollided([]); }}>Reset spawn</button>
          </div>
        </div>
        <div className="rounded-lg border border-[color:var(--ws-line)] p-3">
          <h2 className="text-[14px] font-semibold text-[color:var(--ws-text)]">Drag-part edit (plate thickness)</h2>
          <p className="mb-2 text-[12px] text-[color:var(--ws-muted)]">
            Slider is the in-scene drag shape: typed delta to the server, bounds refuse (never clamp), solvers re-run on the edited IR.
            Current 6.35 mm → target {dragMm} mm.
          </p>
          <label className="flex min-h-[40px] items-center gap-3 text-[13px] text-[color:var(--ws-text)]">
            Thickness
            <input type="range" min={3} max={16} step={0.5} value={dragMm}
              onChange={(e) => setDragMm(Number(e.target.value))} className="min-w-0 flex-1" />
            {dragMm} mm
          </label>
          {B("Apply drag edit", "drag.edit", { ir: EXAMPLE_IR,
            ...dragIntentFromSlider('PLATE:geometry.length', 6.35, dragMm, { snapMm: 0.5, minMm: 3, maxMm: 16 }) })}
        </div>
      </div>
      {run && (
        <div className="mt-4 rounded-lg border border-[color:var(--ws-line)] p-3">
          <h2 className="text-[13px] font-semibold text-[color:var(--ws-arc)]">{run.label} — server result</h2>
          <pre className="mt-2 max-h-[420px] overflow-auto whitespace-pre-wrap break-words text-[12px] leading-relaxed text-[color:var(--ws-text)]">{run.body}</pre>
        </div>
      )}
    </section>
  );
}
