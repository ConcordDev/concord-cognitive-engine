'use client';
/**
 * Engineering — The Calc Pad (approved look 2026-12-22).
 * The sheet is the product: pale-green gridded computation pad, numbered
 * steps with units on every number, double-ruled ANSWER box carrying the
 * GOVERNING (worst) check — a failing check governs and the sheet can
 * never headline PASS over a FAIL. Every number comes from a real macro
 * (beamStudy FEA + hand check, columnBucklingCheck Euler/AISC,
 * connectionCheck AISC J3.6, toleranceChain, robotics FK/IK/A*, bom).
 * Inputs start empty: the pad uses only the values stated, no hidden
 * defaults. Checked: not checked or sealed by a licensed engineer.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { lensRun } from '@/lib/api/client';
import { EngineeringPane } from './EngineeringPane';
import { useEngineeringFea } from './EngineeringFeaProvider';
import type { EngView } from './types';

export interface SheetCheck { id: string; label: string; eta: number; detail: string; basis: string }
/** Governing = worst (largest eta). PASS only if every check eta <= 1. */
export function governingCheck(checks: SheetCheck[]): { governing: SheetCheck | null; pass: boolean } {
  const valid = checks.filter((c) => Number.isFinite(c.eta));
  if (!valid.length) return { governing: null, pass: false };
  const governing = valid.reduce((a, b) => (b.eta > a.eta ? b : a));
  return { governing, pass: governing.eta <= 1 };
}

const ROOMS = ['Pad', 'Frames', 'Calcs', 'Tolerance', 'Robots', 'BOM'] as const;
type Room = (typeof ROOMS)[number];
const BLUE = '#1450c8';
const ink = '#1c2b26';

async function run<T = any>(domain: string, name: string, input: Record<string, unknown> = {}): Promise<T> {
  const r = await lensRun<T>(domain, name, input);
  if (!r.data?.ok) throw new Error(r.data?.error || `${domain}.${name} failed`);
  return r.data.result as T;
}
const num = (s: string) => { const v = parseFloat(s); return Number.isFinite(v) ? v : null; };
const fmt = (v: unknown, d = 2) => (typeof v === 'number' && Number.isFinite(v) ? v.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: 0 }) : '—');

function Field({ label, unit, value, onChange, placeholder }: { label: string; unit: string; value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <label className="block">
      <span className="text-[11px] font-medium text-neutral-600">{label}</span>
      <span className="mt-0.5 flex overflow-hidden rounded-md border border-neutral-300 bg-white focus-within:border-[#1450c8]">
        <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} inputMode="decimal"
          className="w-full min-w-0 px-2 py-1.5 font-mono text-sm text-neutral-900 outline-none [background:#fff]" aria-label={`${label} (${unit})`} />
        <span className="flex items-center bg-neutral-50 px-2 font-mono text-[11px] text-neutral-500">{unit}</span>
      </span>
    </label>
  );
}
const chip = 'inline-flex items-center gap-1 rounded-full border border-emerald-900/20 bg-white/70 px-2 py-0.5 font-mono text-[10px] text-emerald-950';

export function CalcPad() {
  const [room, setRoom] = useState<Room>('Pad');
  const [frameView, setFrameView] = useState<EngView>('geometry');
  const [materials, setMaterials] = useState<any[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Sheet inputs — empty until the engineer states them. No hidden defaults.
  const [project, setProject] = useState(''); const [subject, setSubject] = useState('');
  const [span, setSpan] = useState(''); const [depth, setDepth] = useState('');
  const [flangeW, setFlangeW] = useState(''); const [flangeT, setFlangeT] = useState(''); const [webT, setWebT] = useState('');
  const [loadKn, setLoadKn] = useState(''); const [support, setSupport] = useState('simply-supported');
  const [material, setMaterial] = useState(''); const [reqSf, setReqSf] = useState(''); const [deflLimit, setDeflLimit] = useState('');
  const [axialKn, setAxialKn] = useState(''); const [kFactor, setKFactor] = useState('');
  const [boltDia, setBoltDia] = useState(''); const [boltGrade, setBoltGrade] = useState('a325');
  const [numBolts, setNumBolts] = useState(''); const [connLoadKn, setConnLoadKn] = useState('');
  const [beam, setBeam] = useState<any>(null); const [column, setColumn] = useState<any>(null); const [conn, setConn] = useState<any>(null);
  const [ranAt, setRanAt] = useState<string | null>(null); const [savedAt, setSavedAt] = useState<string | null>(null);
  const [jobs, setJobs] = useState<any[]>([]);
  const [sweepParam, setSweepParam] = useState('height'); const [sweepValues, setSweepValues] = useState(''); const [sweep, setSweep] = useState<any>(null);

  const refreshJobs = useCallback(async () => {
    try { const r = await run<any>('engineering', 'listSimJobs'); setJobs(r.jobs || []); } catch { /* signed-out: honest empty */ }
  }, []);
  useEffect(() => {
    run<any>('engineering', 'materialLibrary').then((r) => setMaterials(r.materials || [])).catch(() => setMaterials([])); // provider Materials panel owns the error+retry surface; don't duplicate it
    refreshJobs();
    run<any>('engineering', 'workspace-get', { key: 'calcpad.sheet' }).then((r) => {
      const s = r.state; if (!s) return;
      setProject(s.project || ''); setSubject(s.subject || ''); setSpan(s.span || ''); setDepth(s.depth || '');
      setFlangeW(s.flangeW || ''); setFlangeT(s.flangeT || ''); setWebT(s.webT || ''); setLoadKn(s.loadKn || '');
      setSupport(s.support || 'simply-supported'); setMaterial(s.material || ''); setSavedAt(r.updatedAt || null);
    }).catch(() => { /* no saved sheet yet */ });
  }, [refreshJobs]);

  const dims = useMemo(() => ({ length: num(span), height: num(depth), flangeWidth: num(flangeW), flangeThickness: num(flangeT), webThickness: num(webT) }), [span, depth, flangeW, flangeT, webT]);
  const ready = Object.values(dims).every((v) => v !== null && v > 0) && (num(loadKn) ?? 0) > 0 && material !== '';

  const checks: SheetCheck[] = useMemo(() => {
    const out: SheetCheck[] = [];
    if (beam) {
      out.push({ id: 'bending', label: 'Bending / combined stress', eta: beam.utilization, detail: `σ = ${fmt(beam.maxStressMPa)} MPa of fy = ${fmt(beam.material?.yield, 0)} MPa`, basis: 'FEA direct-stiffness, hand-check cross-verified' });
      const lim = num(deflLimit);
      if (lim && lim > 0 && dims.length) out.push({ id: 'deflection', label: `Deflection (limit L/${lim})`, eta: beam.maxDeflectionMm / (dims.length / lim), detail: `δ = ${fmt(beam.maxDeflectionMm, 3)} mm, limit ${fmt(dims.length / lim, 3)} mm`, basis: 'stated limit only — no limit, no verdict' });
      const rsf = num(reqSf);
      if (rsf && beam.safetyFactor) out.push({ id: 'sf', label: `Safety factor (required ${rsf})`, eta: rsf / beam.safetyFactor, detail: `achieved SF = ${fmt(beam.safetyFactor)}`, basis: 'yield ÷ max stress, lower of hand/FEA governs' });
    }
    if (column?.axialUtilizationEuler != null) out.push({ id: 'buckling', label: 'Column buckling (Euler)', eta: column.axialUtilizationEuler, detail: `P = ${fmt(column.loadKips)} kips, Pcr = ${fmt(column.Pcr_kips)} kips`, basis: column.honesty?.note || 'Pcr = π²EI/(KL)²' });
    if (conn?.allowableKips && num(connLoadKn)) out.push({ id: 'connection', label: 'Bolted connection shear', eta: (num(connLoadKn)! / 4.4482216152605) / conn.allowableKips, detail: `demand ${fmt(num(connLoadKn)! / 4.4482216152605)} kips of Rn/Ω = ${fmt(conn.allowableKips)} kips`, basis: conn.formula || 'AISC J3.6, bolt shear only' });
    return out;
  }, [beam, column, conn, deflLimit, reqSf, connLoadKn, dims.length]);
  const { governing, pass } = governingCheck(checks);

  async function runCheck() {
    if (!ready) return;
    setBusy(true); setNotice(null); setColumn(null); setConn(null);
    try {
      const b = await run<any>('engineering', 'beamStudy', {
        name: subject || project || 'Calc Pad sheet', dims, loadN: num(loadKn)! * 1000, support, material,
        ...(num(reqSf) ? { requiredSafetyFactor: num(reqSf) } : {}),
      });
      setBeam(b); setRanAt(new Date().toLocaleTimeString());
      if ((num(axialKn) ?? 0) > 0) {
        if (!num(kFactor)) throw new Error('Axial load stated but K factor is blank — the pad will not assume end conditions. State K.');
        const c = await run<any>('engineering', 'columnBucklingCheck', {
          lengthM: dims.length! / 1000, E_Pa: b.material.E * 1e6, I_m4: b.section.IxMm4 * 1e-12,
          A_m2: b.section.areaMm2 * 1e-6, yieldPa: b.material.yield * 1e6, loadN: num(axialKn)! * 1000, K: num(kFactor),
        });
        setColumn(c);
      }
      if (num(boltDia) && num(numBolts)) {
        const c = await run<any>('engineering', 'connectionCheck', { boltDiameter: num(boltDia), boltGrade, numBolts: num(numBolts), loadType: 'single', threads: 'included' });
        setConn(c);
      }
      refreshJobs();
    } catch (e: any) { setNotice(String(e.message || e)); } finally { setBusy(false); }
  }
  async function saveSheet() {
    try {
      const r = await run<any>('engineering', 'workspace-save', { key: 'calcpad.sheet', state: { project, subject, span, depth, flangeW, flangeT, webT, loadKn, support, material } });
      setSavedAt(r.updatedAt); setNotice(`Sheet inputs saved ${new Date(r.updatedAt).toLocaleTimeString()} (${r.bytes} bytes).`);
    } catch (e: any) { setNotice(String(e.message || e)); }
  }
  function exportSheet(kind: 'json' | 'csv') {
    const rows = checks.map((c) => [c.label, c.eta.toFixed(4), c.eta <= 1 ? 'PASS' : 'FAIL', c.detail, c.basis]);
    const body = kind === 'json'
      ? JSON.stringify({ provenance: 'Concord Engineering Calc Pad — computed here, not checked or sealed by a licensed engineer', exportedAt: new Date().toISOString(), project, subject, inputs: { dims, loadKn, support, material, axialKn, kFactor }, checks, governing, pass, beam, column, conn }, null, 2)
      : ['check,eta,verdict,detail,basis', ...rows.map((r) => r.map((x) => `"${String(x).replace(/"/g, '""')}"`).join(','))].join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([body], { type: 'text/plain' }));
    a.download = `calcpad-${new Date().toISOString().slice(0, 10)}.${kind}`; a.click(); URL.revokeObjectURL(a.href);
  }
  async function runSweep() {
    const values = sweepValues.split(/[,\s]+/).map(Number).filter((v) => v > 0);
    if (!ready || values.length < 2) { setNotice('Sweep needs the sheet inputs plus at least two values.'); return; }
    setBusy(true);
    try { setSweep(await run<any>('engineering', 'beamSweep', { dims, loadN: num(loadKn)! * 1000, support, material, param: sweepParam, values })); }
    catch (e: any) { setNotice(String(e.message || e)); } finally { setBusy(false); }
  }

  const sheetBg = { backgroundColor: '#e9f3df', backgroundImage: 'linear-gradient(#cfe3bd 1px,transparent 1px),linear-gradient(90deg,#cfe3bd 1px,transparent 1px),linear-gradient(#b9d69c 1px,transparent 1px),linear-gradient(90deg,#b9d69c 1px,transparent 1px)', backgroundSize: '18px 18px,18px 18px,90px 90px,90px 90px' } as const;
  const hand = { fontFamily: "'Segoe Print','Bradley Hand','Comic Sans MS',cursive" } as const;

  return (
    <div className="min-h-full bg-[#f4f6f1] text-neutral-900">
      <div className="flex flex-wrap items-center gap-1 border-b border-neutral-200 bg-white px-3 py-2" role="tablist" aria-label="Engineering rooms">
        {ROOMS.map((r) => (
          <button key={r} role="tab" aria-selected={room === r} onClick={() => setRoom(r)}
            className={`min-h-[40px] rounded-md px-4 text-sm font-medium ${room === r ? 'text-[#1450c8] underline decoration-2 underline-offset-8' : 'text-neutral-600 hover:text-neutral-900'}`}>{r}</button>
        ))}
        <span className="ml-auto hidden flex-wrap gap-1.5 md:flex">
          <span className={chip}>computed here</span>
          <span className={chip}>{beam ? `material table: ${beam.material?.label}` : 'material table: pick a material'}</span>
          <span className={chip}>units: mm · kN · MPa</span>
        </span>
      </div>
      {notice && <div className="mx-3 mt-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900" role="note">{notice}</div>}

      {room === 'Pad' && (
        <div className="grid items-start gap-3 p-3 xl:grid-cols-[300px_1fr]">
          <section className="h-fit rounded-xl border border-neutral-200 bg-white p-4 shadow-sm" aria-label="Inputs">
            <div className="flex items-center justify-between"><h2 className="font-semibold">Inputs</h2>
              <button className="text-xs text-neutral-500 underline" onClick={() => { setBeam(null); setColumn(null); setConn(null); setSweep(null); }}>Clear results</button></div>
            <div className="mt-3 space-y-2.5">
              <label className="block"><span className="text-[11px] font-medium text-neutral-600">Project</span>
                <input value={project} onChange={(e) => setProject(e.target.value)} placeholder="TEST — name your project" className="mt-0.5 w-full rounded-md border border-neutral-300 px-2 py-1.5 text-sm text-neutral-900 outline-none [background:#fff] focus:border-[#1450c8]" /></label>
              <label className="block"><span className="text-[11px] font-medium text-neutral-600">Subject</span>
                <input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Roof beam check" className="mt-0.5 w-full rounded-md border border-neutral-300 px-2 py-1.5 text-sm text-neutral-900 outline-none [background:#fff] focus:border-[#1450c8]" /></label>
              <Field label="Span L" unit="mm" value={span} onChange={setSpan} placeholder="6000" />
              <div className="grid grid-cols-2 gap-2">
                <Field label="Section depth" unit="mm" value={depth} onChange={setDepth} placeholder="300" />
                <Field label="Flange width" unit="mm" value={flangeW} onChange={setFlangeW} placeholder="150" />
                <Field label="Flange thick." unit="mm" value={flangeT} onChange={setFlangeT} placeholder="10.7" />
                <Field label="Web thick." unit="mm" value={webT} onChange={setWebT} placeholder="7.1" />
              </div>
              <Field label="Point load P (midspan / tip)" unit="kN" value={loadKn} onChange={setLoadKn} placeholder="50" />
              <label className="block"><span className="text-[11px] font-medium text-neutral-600">Support</span>
                <select value={support} onChange={(e) => setSupport(e.target.value)} className="mt-0.5 w-full rounded-md border border-neutral-300 bg-white px-2 py-1.5 text-sm text-neutral-900">
                  <option value="simply-supported">Simply supported</option><option value="fixed">Fixed–fixed</option><option value="cantilever">Cantilever</option>
                </select></label>
              <label className="block"><span className="text-[11px] font-medium text-neutral-600">Material (library — properties stated, never assumed)</span>
                <select value={material} onChange={(e) => setMaterial(e.target.value)} className="mt-0.5 w-full rounded-md border border-neutral-300 bg-white px-2 py-1.5 text-sm text-neutral-900" aria-label="Material">
                  <option value="">{materials.length ? 'Choose material…' : 'Material library unavailable — retry in Frames › Materials'}</option>
                  {materials.map((m) => <option key={m.id} value={m.id}>{m.label} — fy {fmt(m.yield, 0)} MPa</option>)}
                </select></label>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Required SF (opt.)" unit="—" value={reqSf} onChange={setReqSf} />
                <Field label="Defl. limit L/ (opt.)" unit="—" value={deflLimit} onChange={setDeflLimit} placeholder="250" />
                <Field label="Axial load (opt.)" unit="kN" value={axialKn} onChange={setAxialKn} />
                <Field label="K factor (with axial)" unit="—" value={kFactor} onChange={setKFactor} placeholder="1.0" />
                <Field label="Bolt dia. (opt.)" unit="in" value={boltDia} onChange={setBoltDia} placeholder="0.75" />
                <Field label="Bolts (opt.)" unit="no." value={numBolts} onChange={setNumBolts} placeholder="4" />
              </div>
              {(num(boltDia) || num(numBolts)) ? <>
                <label className="block"><span className="text-[11px] font-medium text-neutral-600">Bolt grade</span>
                  <select value={boltGrade} onChange={(e) => setBoltGrade(e.target.value)} className="mt-0.5 w-full rounded-md border border-neutral-300 bg-white px-2 py-1.5 text-sm text-neutral-900">
                    <option value="a307">A307</option><option value="a325">A325</option><option value="a490">A490</option></select></label>
                <Field label="Connection shear demand" unit="kN" value={connLoadKn} onChange={setConnLoadKn} />
              </> : null}
            </div>
            <button disabled={!ready || busy} onClick={runCheck}
              className="mt-4 min-h-[44px] w-full rounded-md bg-[#1450c8] font-semibold text-white shadow disabled:cursor-not-allowed disabled:bg-neutral-300">
              {busy ? 'Solving…' : 'Run check →'}</button>
            {!ready && <p className="mt-2 text-[11px] text-neutral-500">State span, section, load and material — the pad will not fill them in for you.</p>}
            {ranAt && <p className="mt-2 text-center font-mono text-[11px] text-neutral-500">Last run {ranAt}{beam?.elapsedMs != null ? ` · solver ${beam.elapsedMs} ms` : ''}</p>}
            <div className="mt-3 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-[12px] text-emerald-950">Pad uses only the values above.<br />No hidden defaults.</div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button onClick={saveSheet} className="min-h-[40px] rounded-md border border-neutral-300 px-3 text-sm">Save sheet</button>
              <button onClick={() => exportSheet('json')} disabled={!beam} className="min-h-[40px] rounded-md border border-neutral-300 px-3 text-sm disabled:opacity-40">Export JSON</button>
              <button onClick={() => exportSheet('csv')} disabled={!checks.length} className="min-h-[40px] rounded-md border border-neutral-300 px-3 text-sm disabled:opacity-40">Export CSV</button>
            </div>
            {savedAt && <p className="mt-1 font-mono text-[11px] text-neutral-500">Saved {new Date(savedAt).toLocaleString()}</p>}
            <div className="mt-4 border-t border-neutral-100 pt-3">
              <h3 className="text-sm font-semibold">Parameter sweep</h3>
              <div className="mt-2 flex gap-2">
                <select value={sweepParam} onChange={(e) => setSweepParam(e.target.value)} className="rounded-md border border-neutral-300 bg-white px-2 py-1.5 text-sm text-neutral-900" aria-label="Sweep parameter">
                  <option value="height">depth mm</option><option value="length">span mm</option><option value="flangeWidth">flange width mm</option>
                  <option value="flangeThickness">flange t mm</option><option value="webThickness">web t mm</option><option value="loadN">load N</option>
                </select>
                <input value={sweepValues} onChange={(e) => setSweepValues(e.target.value)} placeholder="240, 300, 360" className="min-w-0 flex-1 rounded-md border border-neutral-300 px-2 py-1.5 font-mono text-sm text-neutral-900 [background:#fff]" aria-label="Sweep values" />
                <button onClick={runSweep} disabled={busy} className="min-h-[40px] rounded-md border border-[#1450c8] px-3 text-sm font-medium text-[#1450c8]">Sweep</button>
              </div>
              {sweep?.rows && <div className="mt-2 overflow-x-auto"><table className="w-full font-mono text-[11px]">
                <thead><tr className="text-left text-neutral-500"><th className="py-1">{sweepParam}</th><th>η</th><th>σ MPa</th><th>δ mm</th><th>verdict</th></tr></thead>
                <tbody>{sweep.rows.map((r: any, i: number) => <tr key={i} className="border-t border-neutral-100">
                  <td className="py-1">{fmt(r.value ?? r[sweepParam], 1)}</td><td>{fmt(r.utilization, 3)}</td><td>{fmt(r.maxStressMPa, 1)}</td><td>{fmt(r.maxDeflectionMm, 2)}</td>
                  <td className={r.pass ? 'text-emerald-700' : 'text-red-700'}>{r.error ? 'error' : r.pass ? 'PASS' : 'FAIL'}</td></tr>)}</tbody></table>
                {sweep.lightestPassing && <p className="mt-1 text-[11px] text-neutral-600">Lightest passing: {JSON.stringify(sweep.lightestPassing.value ?? sweep.lightestPassing)}</p>}</div>}
            </div>
            {jobs.length > 0 && <div className="mt-4 border-t border-neutral-100 pt-3">
              <h3 className="text-sm font-semibold">Run history <span className="font-mono text-[11px] text-neutral-500">({jobs.length} recorded)</span></h3>
              <ul className="mt-1 space-y-1 text-[12px] text-neutral-600">{jobs.slice(0, 6).map((j) => (
                <li key={j.id} className="flex justify-between gap-2"><span className="truncate">{j.name}</span><span className="font-mono text-[10px]">{j.type} · {new Date(j.createdAt).toLocaleDateString()}</span></li>))}</ul></div>}
          </section>

          <section className="min-w-0 rounded-xl border border-emerald-900/25 p-4 shadow-sm sm:p-6" style={sheetBg} aria-label="Calculation sheet">
            <div className="flex flex-wrap items-baseline justify-between gap-2" style={{ color: ink }}>
              <h2 className="text-2xl underline decoration-1 underline-offset-4" style={hand}>{subject || project || 'Untitled check'}</h2>
              <span className="font-mono text-[11px]">Sheet 01 · {support} · point load</span>
            </div>
            {!beam ? (
              <div className="mt-10 rounded-lg border border-dashed border-emerald-900/40 bg-white/50 p-6 text-center">
                <p className="text-lg" style={hand}>Blank sheet.</p>
                <p className="mx-auto mt-2 max-w-md text-sm text-neutral-700">State the span, section, load and material on the left, then Run check. The diagram, numbered steps and governing answer are drawn from the solver&apos;s return — nothing is pre-filled or illustrative.</p>
              </div>
            ) : (
              <div className="mt-4 grid gap-5 lg:grid-cols-[minmax(260px,420px)_1fr]">
                <div>
                  <BeamDiagram spanMm={dims.length!} loadKn={num(loadKn)!} support={support} eta={beam.utilization} />
                  <p className="mt-1 text-center font-mono text-[11px]" style={{ color: ink }}>
                    Section {fmt(dims.height, 0)}×{fmt(dims.flangeWidth, 0)} mm · A = {fmt(beam.section?.areaMm2, 0)} mm² · Ix = {fmt(beam.section?.IxMm4 / 1e4, 0)} cm⁴ · {beam.material?.label}</p>
                  <div className="mt-3 space-y-1.5">
                    {checks.map((c) => (
                      <div key={c.id} className={`rounded-md border px-3 py-2 ${c.eta > 1 ? 'border-red-600 bg-red-50' : 'border-emerald-900/30 bg-white/60'}`}>
                        <div className="flex justify-between font-mono text-[12px]"><span>{c.eta > 1 ? '✕ FAIL' : '✓'} {c.label}</span><b>η = {c.eta.toFixed(3)}</b></div>
                        <p className="font-mono text-[11px] text-neutral-700">{c.detail}</p>
                        <p className="text-[10px] text-neutral-500">{c.basis}</p>
                      </div>))}
                  </div>
                </div>
                <ol className="space-y-4" style={{ color: ink }}>
                  <Step n={1} title="Load & span" hand={hand}>
                    P = {fmt(num(loadKn))} kN at {support === 'cantilever' ? 'tip' : 'midspan'} · L = {fmt(dims.length, 0)} mm = {fmt(dims.length! / 1000, 3)} m · {support}
                  </Step>
                  <Step n={2} title="Section & material" hand={hand}>
                    A = {fmt(beam.section?.areaMm2, 0)} mm² · Ix = {fmt(beam.section?.IxMm4, 0)} mm⁴ · E = {fmt(beam.material?.E, 0)} MPa · fy = {fmt(beam.material?.yield, 0)} MPa
                    <span className="block text-[11px]">{beam.materialNote} · provenance: {beam.provenance?.material?.status || 'material table'}{beam.provenance?.material?.source ? ` — ${beam.provenance.material.source}` : ''}</span>
                  </Step>
                  <Step n={3} title="Stress — FEA vs hand calc" hand={hand}>
                    σ<sub>FEA</sub> = {fmt(beam.maxStressMPa)} MPa · σ<sub>hand</sub> = {fmt(beam.handCheck?.maxStressMPa)} MPa
                    {beam.handCheck ? ` · agreement ${beam.handCheck.agrees ? '✓ within' : '✕ outside'} ${fmt((beam.handCheck.tolerance ?? 0.02) * 100, 0)}% (err ${fmt(beam.handCheck.stressError * 100, 2)}%)` : ''}
                  </Step>
                  <Step n={4} title="Deflection & safety factor" hand={hand}>
                    δ = {fmt(beam.maxDeflectionMm, 3)} mm (L/{dims.length && beam.maxDeflectionMm ? fmt(dims.length / beam.maxDeflectionMm, 0) : '—'}) · hand δ = {fmt(beam.handCheck?.maxDeflectionMm, 3)} mm · SF = fy/σ = {fmt(beam.safetyFactor)}
                    {beam.safetyCheck?.stated ? <span className="block text-[11px]">Required SF check: {JSON.stringify(beam.safetyCheck.verdict ?? beam.safetyCheck.status ?? '')} {beam.safetyCheck.margin != null ? `margin ${fmt(beam.safetyCheck.margin)}` : ''}</span> : null}
                  </Step>
                  {column && <Step n={5} title="Column buckling" hand={hand}>
                    Pcr = π²EI/(KL)² = {fmt(column.Pcr_kips)} kips ({fmt(column.Pcr_N / 1000, 1)} kN) · K = {column.K} ({column.endConditions})
                    <span className="block text-[11px]">{column.factorOfSafetyNote || `AISC strength allowable ${fmt(column.steelStrength?.allowableKips)} kips · FS ${fmt(column.factorOfSafety)}`} · {column.honesty?.label}</span>
                  </Step>}
                  {conn && <Step n={column ? 6 : 5} title="Bolted connection" hand={hand}>
                    Rn/Ω = {fmt(conn.allowableKips)} kips ({fmt(conn.perBoltKips)} kips/bolt × {numBolts}) · LRFD φRn = {fmt(conn.designStrengthLrfdKips)} kips
                    <span className="block text-[11px]">{conn.formula} · bolt shear only — bearing/tear-out can govern</span>
                  </Step>}
                  {(beam.warnings || []).length > 0 && <li className="rounded-md border border-amber-400 bg-amber-50 px-3 py-2 text-[12px] text-amber-900">
                    {beam.warnings.map((w: string, i: number) => <p key={i}>⚠ {w}</p>)}</li>}
                  {governing && (
                    <li className={`rounded-lg border-4 border-double p-4 ${pass ? 'border-emerald-800 bg-white/70' : 'border-red-700 bg-red-50'}`} aria-label="Answer governing value">
                      <p className="text-sm underline underline-offset-4" style={hand}>ANSWER — Governing value ({governing.label})</p>
                      <div className="mt-1 flex flex-wrap items-center gap-3">
                        <span className="font-mono text-4xl font-bold">η = {governing.eta.toFixed(3)}</span>
                        <span className={`rounded px-2 py-1 font-mono text-sm font-bold text-white ${pass ? 'bg-emerald-700' : 'bg-red-700'}`}>{pass ? '✓ PASS' : '✕ FAIL'}</span>
                        <span className="font-mono text-[12px]">{governing.detail} · η ≤ 1.00 required · worst of {checks.length} check{checks.length === 1 ? '' : 's'} governs</span>
                      </div>
                      {!pass && <p className="mt-1 text-[12px] text-red-800">The failing check governs — this sheet does not pass. Resize, stiffen, or reduce load and re-run.</p>}
                    </li>)}
                </ol>
              </div>
            )}
            <div className="mt-6 grid grid-cols-2 border border-emerald-950/50 bg-white/60 font-mono text-[11px] md:grid-cols-6" style={{ color: ink }}>
              {[['Project', project || '—'], ['Subject', subject || '—'], ['Sheet', '01 / 01'], ['By', '—'], ['Checked', 'Not checked or sealed by a licensed engineer'], ['Date', ranAt ? new Date().toLocaleDateString() : '— not run']].map(([k, v]) => (
                <div key={k} className="border-emerald-950/30 px-2 py-1.5 md:border-l md:first:border-l-0"><span className="block text-[9px] uppercase tracking-wide text-neutral-500">{k}</span><span className={k === 'Checked' ? 'font-semibold text-red-800' : ''}>{v}</span></div>))}
            </div>
          </section>
        </div>
      )}

      {room === 'Frames' && (
        <div className="p-3">
          <div className="mb-3 flex flex-wrap gap-1.5" role="tablist" aria-label="Frame model views">
            {([['geometry', 'Geometry'], ['model', 'Model'], ['loads', 'Loads'], ['materials', 'Materials'], ['analysis', 'Analysis'], ['results', 'Results'], ['physics', 'Multi-physics'], ['feed', 'Feed'], ['actions', 'Actions']] as [EngView, string][]).map(([id, label]) => (
              <button key={id} role="tab" aria-selected={frameView === id} onClick={() => setFrameView(id)}
                className={`min-h-[40px] rounded-full border px-3 text-sm ${frameView === id ? 'border-[#1450c8] bg-[#1450c8] text-white' : 'border-neutral-300 bg-white'}`}>{label}</button>))}
          </div>
          <FeaReceipts />
          <div className="rounded-xl border border-neutral-200 bg-neutral-950 p-3 text-neutral-100"><EngineeringPane active={frameView} /></div>
          <p className="mt-2 text-[12px] text-neutral-500">Full frame model → loads → direct-stiffness FEA → results. Model starts empty; nothing is solved until you build it. Estimates only, not a stamped analysis.</p>
        </div>
      )}
      {room === 'Calcs' && <div className="space-y-3 p-3"><UnitStrip /><div className="rounded-xl border border-neutral-200 bg-neutral-950 p-3 text-neutral-100"><EngineeringPane active="calcs" /></div></div>}
      {room === 'Tolerance' && <div className="p-3"><div className="rounded-xl border border-neutral-200 bg-neutral-950 p-3 text-neutral-100"><EngineeringPane active="tolerance" /></div></div>}
      {room === 'Robots' && <RobotsRoom />}
      {room === 'BOM' && <div className="space-y-3 p-3"><DerivedBom /><div className="rounded-xl border border-neutral-200 bg-neutral-950 p-3 text-neutral-100"><EngineeringPane active="bom" /></div></div>}

      <nav className="mx-3 mb-4 grid gap-2 rounded-xl border border-neutral-200 bg-white p-3 sm:grid-cols-4" aria-label="Ecosystem">
        {[['Design in ConKay', '/lenses/conkay', 'Geometry & loads'], ['Parts in Marketplace', '/lenses/marketplace', 'Sections, plates, price-0 stays free'], ['Review in Calendar', '/lenses/calendar', 'Schedule checks & sign-off'], ['Robots lens', '/lenses/robotics', 'Fleet & missions']].map(([t, href, sub]) => (
          <Link key={href} href={href} className="rounded-lg border border-neutral-100 px-3 py-2 hover:border-[#1450c8]">
            <span className="block text-sm font-medium text-[#1450c8]">{t} →</span><span className="block text-[11px] text-neutral-500">{sub}</span></Link>))}
      </nav>
    </div>
  );
}

function Step({ n, title, hand, children }: { n: number; title: string; hand: React.CSSProperties; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 border-[#1450c8] font-mono text-sm font-bold text-[#1450c8]">{n}</span>
      <div className="min-w-0"><p className="text-lg leading-tight" style={hand}>{title}</p>
        <p className="font-mono text-[13px] leading-relaxed">{children}</p></div>
    </li>
  );
}

/** Beam diagram drawn from the stated inputs only (span, load, support). */
function BeamDiagram({ spanMm, loadKn, support, eta }: { spanMm: number; loadKn: number; support: string; eta: number }) {
  const x0 = 50, x1 = 370, y = 120, mid = support === 'cantilever' ? x1 : (x0 + x1) / 2;
  return (
    <svg viewBox="0 0 420 210" className="w-full rounded-md border border-emerald-900/30 bg-white/50" role="img" aria-label={`Beam diagram, ${support}, span ${spanMm} millimetres, point load ${loadKn} kilonewtons`}>
      <line x1={x0} y1={y} x2={x1} y2={y} stroke={ink} strokeWidth={7} />
      <line x1={mid} y1={34} x2={mid} y2={y - 8} stroke={BLUE} strokeWidth={2.5} />
      <path d={`M ${mid - 7} ${y - 20} L ${mid} ${y - 6} L ${mid + 7} ${y - 20}`} fill="none" stroke={BLUE} strokeWidth={2.5} />
      <text x={mid} y={24} textAnchor="middle" fontFamily="monospace" fontSize={13} fill={BLUE}>P = {loadKn} kN</text>
      {support !== 'cantilever' && <>
        <path d={`M ${x0 - 14} ${y + 22} L ${x0} ${y + 5} L ${x0 + 14} ${y + 22} Z`} fill="none" stroke={ink} strokeWidth={2} />
        <line x1={x0 - 20} y1={y + 22} x2={x0 + 20} y2={y + 22} stroke={ink} strokeWidth={2} />
        <text x={x0} y={y + 40} textAnchor="middle" fontSize={11} fontFamily="monospace">{support === 'fixed' ? 'Fixed' : 'Pinned'}</text>
        <path d={`M ${x1 - 14} ${y + 16} L ${x1} ${y + 5} L ${x1 + 14} ${y + 16} Z`} fill="none" stroke={ink} strokeWidth={2} />
        <circle cx={x1 - 8} cy={y + 21} r={4} fill="none" stroke={ink} /><circle cx={x1 + 8} cy={y + 21} r={4} fill="none" stroke={ink} />
        <text x={x1} y={y + 42} textAnchor="middle" fontSize={11} fontFamily="monospace">{support === 'fixed' ? 'Fixed' : 'Roller'}</text>
      </>}
      {support === 'cantilever' && <>
        <line x1={x0} y1={y - 55} x2={x0} y2={y + 55} stroke={ink} strokeWidth={4} />
        {[-45, -25, -5, 15, 35].map((dy) => <line key={dy} x1={x0} y1={y + dy} x2={x0 - 14} y2={y + dy + 12} stroke={ink} strokeWidth={1.5} />)}
        <text x={x0} y={y + 72} textAnchor="middle" fontSize={11} fontFamily="monospace">Fixed</text>
      </>}
      <line x1={x0} y1={188} x2={x1} y2={188} stroke={ink} strokeWidth={1} />
      <text x={(x0 + x1) / 2} y={204} textAnchor="middle" fontFamily="monospace" fontSize={12}>L = {spanMm.toLocaleString()} mm</text>
      <text x={x1} y={60} textAnchor="end" fontFamily="monospace" fontSize={12} fill={eta > 1 ? '#b91c1c' : '#166534'}>η = {eta.toFixed(3)}</text>
    </svg>
  );
}

function UnitStrip() {
  const [value, setValue] = useState(''); const [from, setFrom] = useState('mm'); const [to, setTo] = useState('in'); const [out, setOut] = useState<string | null>(null);
  const units = ['mm', 'in', 'm', 'ft', 'kg', 'lb', 'n', 'lbf', 'mpa', 'psi', 'c', 'f', 'nm', 'ftlb', 'l', 'gal'];
  return (
    <section className="flex flex-wrap items-end gap-2 rounded-xl border border-neutral-200 bg-white p-3" aria-label="Unit converter">
      <h3 className="w-full text-sm font-semibold">Unit converter <span className="font-normal text-neutral-500">(server conversion table; unsupported pairs say so)</span></h3>
      <input value={value} onChange={(e) => setValue(e.target.value)} placeholder="Value" inputMode="decimal" className="w-28 rounded-md border border-neutral-300 px-2 py-1.5 font-mono text-sm text-neutral-900 [background:#fff]" aria-label="Value to convert" />
      <select value={from} onChange={(e) => setFrom(e.target.value)} className="rounded-md border border-neutral-300 bg-white px-2 py-1.5 font-mono text-sm text-neutral-900" aria-label="From unit">{units.map((u) => <option key={u}>{u}</option>)}</select>
      <span>→</span>
      <select value={to} onChange={(e) => setTo(e.target.value)} className="rounded-md border border-neutral-300 bg-white px-2 py-1.5 font-mono text-sm text-neutral-900" aria-label="To unit">{units.map((u) => <option key={u}>{u}</option>)}</select>
      <button className="min-h-[40px] rounded-md bg-[#1450c8] px-4 text-sm font-semibold text-white" onClick={async () => {
        try { const r = await run<any>('engineering', 'unitConvert', { value: num(value), from, to }); setOut(`${r.input} = ${r.output}`); }
        catch (e: any) { setOut(`Not converted: ${e.message}`); }
      }}>Convert</button>
      {out && <span className="font-mono text-sm" role="status">{out}</span>}
    </section>
  );
}

function DerivedBom() {
  const [bom, setBom] = useState<any>(null); const [err, setErr] = useState<string | null>(null);
  useEffect(() => { run<any>('engineering', 'bom', {}).then(setBom).catch((e) => setErr(String(e.message || e))); }, []);
  return (
    <section className="rounded-xl border border-neutral-200 bg-white p-3" aria-label="BOM from your model and parts">
      <h3 className="text-sm font-semibold">BOM — from your saved frame model &amp; parts</h3>
      {err && <p className="mt-1 text-sm text-red-700">{err}</p>}
      {bom?.message && <p className="mt-1 text-sm text-neutral-600">{bom.message} Build a frame in Frames or save parts; lines derive from those records, costs stay TBD until priced below.</p>}
      {bom?.bom && <>
        <div className="mt-2 overflow-x-auto"><table className="w-full text-left text-[12px]">
          <thead><tr className="text-neutral-500"><th className="py-1">Part</th><th>Description</th><th>Qty</th><th>Unit cost</th><th>Supplier</th></tr></thead>
          <tbody>{bom.bom.map((b: any, i: number) => <tr key={i} className="border-t border-neutral-100">
            <td className="py-1 font-mono">{b.partNumber}</td><td>{b.description}</td><td className="font-mono">{b.quantity}</td>
            <td className="font-mono">{b.unitCost ? `$${fmt(b.unitCost)}` : 'TBD'}</td><td>{b.supplier}</td></tr>)}</tbody></table></div>
        <p className="mt-1 font-mono text-[11px] text-neutral-500">{bom.totalLineItems} lines · {bom.totalParts} parts · total ${fmt(bom.totalCost)} · critical path {bom.criticalPath}
          {bom.derivedFrom ? ` · derived: ${bom.derivedFrom.modelMemberGroups} member groups + ${bom.derivedFrom.savedParts} saved parts` : ''}</p></>}
    </section>
  );
}

function RobotsRoom() {
  const [links, setLinks] = useState(''); const [angles, setAngles] = useState('');
  const [targetX, setTargetX] = useState(''); const [targetY, setTargetY] = useState('');
  const [fk, setFk] = useState<any>(null); const [ik, setIk] = useState<any>(null);
  const [fleet, setFleet] = useState<any[]>([]); const [robotName, setRobotName] = useState(''); const [msg, setMsg] = useState<string | null>(null);
  const parse = (s: string) => s.split(/[,\s]+/).map(Number).filter((v) => Number.isFinite(v));
  const loadFleet = useCallback(async () => {
    try { const r = await run<any>('robotics', 'fleetList'); setFleet(r.robots || r.fleet || []); } catch { setFleet([]); }
  }, []);
  useEffect(() => { loadFleet(); }, [loadFleet]);
  const arm = (pts: any[] | undefined) => {
    if (!pts?.length) return null;
    const max = Math.max(1, ...pts.flatMap((p) => [Math.abs(p.x), Math.abs(p.y)]));
    const s = 130 / max;
    return <svg viewBox="0 0 300 300" className="w-full max-w-[320px] rounded-md border border-neutral-200 bg-white" role="img" aria-label="Robot arm pose from solver points">
      <line x1={150} y1={0} x2={150} y2={300} stroke="#e5e7eb" /><line x1={0} y1={150} x2={300} y2={150} stroke="#e5e7eb" />
      <polyline fill="none" stroke={BLUE} strokeWidth={4} strokeLinejoin="round" points={pts.map((p) => `${150 + p.x * s},${150 - p.y * s}`).join(' ')} />
      {pts.map((p, i) => <circle key={i} cx={150 + p.x * s} cy={150 - p.y * s} r={5} fill={i === pts.length - 1 ? '#dc2626' : ink} />)}
    </svg>;
  };
  return (
    <div className="grid gap-3 p-3 lg:grid-cols-2">
      <section className="rounded-xl border border-neutral-200 bg-white p-4" aria-label="Robot kinematics">
        <h3 className="font-semibold">Arm kinematics <span className="text-sm font-normal text-neutral-500">2-D links, mm &amp; degrees — stated by you, solved on server</span></h3>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <label className="block"><span className="text-[11px] text-neutral-600">Link lengths (mm, comma list)</span>
            <input value={links} onChange={(e) => setLinks(e.target.value)} placeholder="300, 250, 150" className="mt-0.5 w-full rounded-md border border-neutral-300 px-2 py-1.5 font-mono text-sm text-neutral-900 [background:#fff]" /></label>
          <label className="block"><span className="text-[11px] text-neutral-600">Joint angles (°, comma list)</span>
            <input value={angles} onChange={(e) => setAngles(e.target.value)} placeholder="45, -30, 60" className="mt-0.5 w-full rounded-md border border-neutral-300 px-2 py-1.5 font-mono text-sm text-neutral-900 [background:#fff]" /></label>
          <Field label="IK target X" unit="mm" value={targetX} onChange={setTargetX} />
          <Field label="IK target Y" unit="mm" value={targetY} onChange={setTargetY} />
        </div>
        <div className="mt-3 flex gap-2">
          <button className="min-h-[44px] rounded-md bg-[#1450c8] px-4 font-semibold text-white" onClick={async () => {
            try { setFk(await run('robotics', 'forwardKinematics', { links: parse(links), angles: parse(angles) })); setMsg(null); }
            catch (e: any) { setMsg(String(e.message || e)); } }}>Forward kinematics</button>
          <button className="min-h-[44px] rounded-md border border-[#1450c8] px-4 font-medium text-[#1450c8]" onClick={async () => {
            try { setIk(await run('robotics', 'inverseKinematics', { links: parse(links), targetX: num(targetX), targetY: num(targetY) })); setMsg(null); }
            catch (e: any) { setMsg(String(e.message || e)); } }}>Inverse (CCD)</button>
        </div>
        {msg && <p className="mt-2 text-sm text-red-700" role="status">{msg}</p>}
        {fk && <div className="mt-3 flex flex-wrap gap-3">{arm(fk.points)}
          <p className="font-mono text-[12px]">End effector ({fmt(fk.endEffector?.x, 1)}, {fmt(fk.endEffector?.y, 1)}) mm<br />Orientation {fmt(fk.orientation, 1)}° · reach {fmt(fk.maxReach, 0)} mm<br />Extension {fk.extension} · {fk.dof} DOF</p></div>}
        {ik && <div className="mt-3 flex flex-wrap gap-3">{arm(ik.points)}
          <p className="font-mono text-[12px]">IK {ik.reachable ? 'reachable' : 'UNREACHABLE — beyond total link length'}<br />
            Angles [{(ik.angles || []).join(', ')}]°<br />End ({fmt(ik.endEffector?.x, 1)}, {fmt(ik.endEffector?.y, 1)}) mm · error {fmt(ik.error, 2)} mm<br />
            {ik.converged ? 'Converged' : 'Did not converge'} in {ik.iterations} iterations (CCD)</p></div>}
      </section>
      <section className="h-fit rounded-xl border border-neutral-200 bg-white p-4" aria-label="Robot fleet">
        <h3 className="font-semibold">Fleet <span className="font-mono text-[11px] text-neutral-500">({fleet.length} registered)</span></h3>
        {fleet.length === 0 ? <p className="mt-2 text-sm text-neutral-600">No robots registered to your account. Register one below — it records the robot; it does not claim a live connection or telemetry.</p>
          : <ul className="mt-2 space-y-1 text-sm">{fleet.map((r: any, i: number) => <li key={r.id || i} className="flex justify-between border-b border-neutral-100 py-1">
            <span>{r.name || r.id}</span><span className="font-mono text-[11px] text-neutral-500">{r.status || r.type || ''}</span></li>)}</ul>}
        <div className="mt-3 flex gap-2">
          <input value={robotName} onChange={(e) => setRobotName(e.target.value)} placeholder="TEST arm-01" className="min-w-0 flex-1 rounded-md border border-neutral-300 px-2 py-1.5 text-sm text-neutral-900 [background:#fff]" aria-label="Robot name" />
          <button className="min-h-[44px] rounded-md bg-[#1450c8] px-4 font-semibold text-white" onClick={async () => {
            if (!robotName.trim()) return;
            try { await run('robotics', 'fleetRegister', { name: robotName.trim() }); setRobotName(''); loadFleet(); setMsg(null); }
            catch (e: any) { setMsg(String(e.message || e)); } }}>Register</button>
        </div>
        <p className="mt-2 text-[12px] text-neutral-500">Missions, telemetry playback, safety envelopes and grid path-planning live in the <Link className="text-[#1450c8] underline" href="/lenses/robotics">Robots lens</Link> — same records, no copy.</p>
      </section>
    </div>
  );
}

/** FEA receipts (FIX-engineering-011): FoS, max moment, reactions from the
 *  solver return — shown in Frames, where the frame solve lives. */
function FeaReceipts() {
  const { summary, feaResult, status } = useEngineeringFea();
  if (!summary) return status ? <p className="mb-3 rounded-md border border-neutral-200 bg-white px-3 py-2 text-sm">{status}</p> : null;
  const fr = feaResult as unknown as { reactions?: Array<{ nodeId: string; dof: string; force: number }>; memberForces?: Array<{ momentI?: number; momentJ?: number }> } | null;
  const reactionsByNode = new Map<string, Array<{ dof: string; force: number }>>();
  for (const r of fr?.reactions ?? []) {
    if (Math.abs(r.force) < 1e-9) continue;
    const arr = reactionsByNode.get(r.nodeId) ?? []; arr.push({ dof: r.dof, force: r.force }); reactionsByNode.set(r.nodeId, arr);
  }
  const maxMoment = Math.max(0, ...(fr?.memberForces ?? []).flatMap((m) => [Math.abs(m.momentI ?? 0), Math.abs(m.momentJ ?? 0)]));
  const fos = summary.maxUtilization > 0 ? 1 / summary.maxUtilization : null;
  const tile = 'rounded-xl border border-neutral-200 bg-white p-3 text-center';
  return (
    <div className="mb-3 grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6" aria-label="FEA receipts">
      <div className={tile}><p className="text-[11px] text-neutral-500">Max Displacement</p><p className="font-mono font-bold">{fmt(summary.maxDisplacement, 4)}&quot;</p></div>
      <div className={tile}><p className="text-[11px] text-neutral-500">Max Utilization</p><p className={`font-mono font-bold ${summary.maxUtilization > 1 ? 'text-red-700' : 'text-emerald-700'}`}>{fmt(summary.maxUtilization * 100, 1)}%</p></div>
      <div className={tile}><p className="text-[11px] text-neutral-500">All Members</p><p className={`font-bold ${summary.allPass ? 'text-emerald-700' : 'text-red-700'}`}>{summary.allPass ? 'PASS ✓' : 'FAIL ✗'}</p></div>
      <div className={tile}><p className="text-[11px] text-neutral-500">Factor of Safety</p><p className="font-mono font-bold">{fos !== null ? fos.toFixed(2) : '—'}</p><p className="text-[10px] text-neutral-400">1 ÷ max utilization</p></div>
      <div className={tile}><p className="text-[11px] text-neutral-500">Max Bending Moment</p><p className="font-mono font-bold">{maxMoment.toFixed(2)}</p><p className="text-[10px] text-neutral-400">largest member end moment</p></div>
      <div className={tile}><p className="text-[11px] text-neutral-500">Support Reactions</p>
        {reactionsByNode.size === 0 ? <p className="font-mono text-sm text-neutral-400">none</p> :
          <ul className="text-left font-mono text-[11px]">{[...reactionsByNode.entries()].map(([nodeId, rs]) => (
            <li key={nodeId}>{nodeId}: {rs.map((r) => `${r.dof} ${r.force.toFixed(2)}`).join(' · ')}</li>))}</ul>}</div>
    </div>
  );
}
