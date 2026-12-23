'use client';
/**
 * Lab Analysis room — calibration curve, Westgard QC / Levey–Jennings,
 * factorial experiment design, sample chain-of-custody. Every input is
 * typed by the user; results carry computed-here provenance + formula.
 * Nothing is pre-filled with example data.
 */
import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { chip, chipAmber, chipStone, card, input, btn, primary, ComputedChip, ScatterChart, LeveyJennings, parsePairs, type Act } from './bench-shared';

type Tool = 'calibration' | 'qc' | 'design' | 'custody';
const TOOLS: { id: Tool; label: string }[] = [
  { id: 'calibration', label: 'Calibration curve' },
  { id: 'qc', label: 'QC · Westgard' },
  { id: 'design', label: 'Experiment design' },
  { id: 'custody', label: 'Sample custody' },
];

export default function AnalysisRoom({ act, busy }: { act: Act; busy: boolean }) {
  const [tool, setTool] = useState<Tool>('calibration');
  // calibration
  const [standards, setStandards] = useState('');
  const [unknowns, setUnknowns] = useState('');
  const [model, setModel] = useState('linear');
  const [cal, setCal] = useState<any>(null);
  // qc
  const [controls, setControls] = useState('');
  const [tMean, setTMean] = useState(''); const [tSD, setTSD] = useState('');
  const [qc, setQc] = useState<any>(null); const [trend, setTrend] = useState<any>(null);
  // design
  const [factors, setFactors] = useState(''); const [dType, setDType] = useState('full-factorial');
  const [reps, setReps] = useState('1'); const [design, setDesign] = useState<any>(null);
  // custody
  const [samples, setSamples] = useState<any[]>([]);
  const [sForm, setSForm] = useState({ id: '', type: '', receivedAt: '', steps: '' });
  const [custody, setCustody] = useState<any>(null);

  const stdPts = parsePairs(standards).map(([concentration, response]) => ({ concentration, response }));
  const fitPts = cal && stdPts.length ? (() => {
    const xs = stdPts.map(p => p.concentration); const lo = Math.min(...xs), hi = Math.max(...xs);
    const c = cal.coefficients;
    const f = (x: number) => cal.model === 'linear' ? c.slope * x + c.intercept
      : cal.model === 'quadratic' ? c.a * x * x + c.b * x + c.c
      : c.D + (c.A - c.D) / (1 + Math.pow(Math.max(x, 1e-9) / c.C, c.B));
    return Array.from({ length: 25 }, (_, i) => { const x = lo + (hi - lo) * i / 24; return { x, y: f(x) }; });
  })() : undefined;

  const controlRows = controls.split('\n').map(l => l.trim()).filter(Boolean).map(l => {
    const parts = l.split(',').map(s => s.trim());
    return parts.length >= 2 && Number.isFinite(Number(parts[1])) && !Number.isFinite(Number(parts[0]))
      ? { date: parts[0], value: Number(parts[1]) } : { date: '', value: Number(parts[0]) };
  }).filter(r => Number.isFinite(r.value));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Analysis tools">
        {TOOLS.map(t => (
          <button key={t.id} role="tab" aria-selected={tool === t.id} onClick={() => setTool(t.id)}
            className={`min-h-[40px] rounded-full px-4 text-sm font-medium ${tool === t.id ? 'bg-gradient-to-b from-[#3a6b47] to-[#2f5d3a] text-white shadow-[0_4px_12px_-4px_rgba(47,93,58,0.7)]' : 'border border-[#d8d0bf] bg-[#fffdf8] text-stone-700 hover:bg-[#f3efe4]'}`}>{t.label}</button>
        ))}
        <span className={`${chipStone} ml-auto`}>inputs are yours — nothing pre-filled</span>
      </div>

      {tool === 'calibration' && (
        <section className={`${card} p-5`} aria-label="Calibration curve">
          <h2 className="text-xl font-semibold">Calibration curve</h2>
          <p className="mt-1 text-sm text-stone-500">Enter your standards, one per line as <span className="font-mono">concentration, response</span>. The fit, residuals and unknown concentrations are computed from exactly those points.</p>
          <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
            <div className="space-y-3">
              <label className="block text-sm font-medium">Standards
                <textarea aria-label="Standards, concentration comma response per line" className={`${input} mt-1 w-full py-2 font-mono`} rows={7} value={standards} onChange={e => setStandards(e.target.value)} placeholder={'0, 0.012\n1, 0.118\n2, 0.231'} /></label>
              <label className="block text-sm font-medium">Unknowns <span className="font-normal text-stone-500">(id, response per line — optional)</span>
                <textarea aria-label="Unknowns, id comma response per line" className={`${input} mt-1 w-full py-2 font-mono`} rows={3} value={unknowns} onChange={e => setUnknowns(e.target.value)} placeholder={'sample-A, 0.174'} /></label>
              <div className="flex gap-2">
                <select aria-label="Fit model" className={input} value={model} onChange={e => setModel(e.target.value)}>
                  <option value="linear">Linear</option><option value="quadratic">Quadratic</option><option value="4PL">4PL logistic</option>
                </select>
                <button className={`${primary} flex-1`} disabled={busy || stdPts.length < 2}
                  onClick={async () => {
                    const unk = unknowns.split('\n').map(l => l.trim()).filter(Boolean).map(l => {
                      const [id, resp] = l.split(',').map(s => s.trim());
                      return { id, response: Number(resp) };
                    }).filter(u => u.id && Number.isFinite(u.response));
                    const r = await act('calibrationCurve', { standards: stdPts, unknowns: unk, model });
                    if (r) setCal(r);
                  }}>{busy ? <Loader2 className="inline h-4 w-4 animate-spin" /> : null} Fit curve ({stdPts.length} standards)</button>
              </div>
              {stdPts.length < 2 && <p className="text-xs text-stone-500">At least 2 standards are needed to fit — the button stays off until then.</p>}
            </div>
            <div>
              {!cal && <p className="py-14 text-center text-sm text-stone-500">No fit yet. Your entered standards will plot here with the fitted line.</p>}
              {cal && (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-lg font-semibold">{cal.equation}</span>
                    <span className={chip}>R² {cal.rSquared} · {cal.fitQuality}</span>
                    <ComputedChip from={`${stdPts.length} entered standards`} />
                  </div>
                  <ScatterChart points={stdPts.map(p => ({ x: p.concentration, y: p.response }))} fit={fitPts} xLabel="concentration (your units)" yLabel="response" />
                  <p className="text-xs text-stone-500">Dots are your entered standards; the orange line is the {cal.model} fit over their range ({cal.range.min}–{cal.range.max}). LOD {cal.limits?.lod ?? '—'} · LOQ {cal.limits?.loq ?? '—'} (only with a blank standard, linear model).</p>
                  <div className="mt-3 grid gap-4 md:grid-cols-2">
                    <table className="w-full text-sm"><caption className="pb-1 text-left font-medium">Back-calculated standards</caption>
                      <thead><tr className="text-left text-stone-500"><th>Conc.</th><th>Response</th><th>Back-calc</th><th>Error %</th></tr></thead>
                      <tbody>{cal.standardResiduals.map((r: any, i: number) => (
                        <tr key={i} className="border-t border-stone-100 font-mono"><td>{r.concentration}</td><td>{r.response}</td><td>{r.backCalculated ?? '—'}</td><td>{r.errorPercent ?? '—'}</td></tr>))}</tbody></table>
                    <div>
                      <p className="pb-1 font-medium">Unknowns</p>
                      {cal.unknownResults.length === 0 && <p className="text-sm text-stone-500">None entered.</p>}
                      <ul className="space-y-1 text-sm">{cal.unknownResults.map((u: any) => (
                        <li key={u.id} className="flex flex-wrap gap-2"><span className="font-medium">{u.id}</span>
                          <span className="font-mono">response {u.response} → {u.computedConcentration ?? 'not solvable'}</span>
                          {u.computedConcentration != null && (u.withinRange ? <span className={chip}>within standard range</span> : <span className={chipAmber}>outside standard range — extrapolation</span>)}
                        </li>))}</ul>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </section>
      )}

      {tool === 'qc' && (
        <section className={`${card} p-5`} aria-label="Quality control">
          <h2 className="text-xl font-semibold">QC — Westgard rules &amp; Levey–Jennings</h2>
          <p className="mt-1 text-sm text-stone-500">Enter control values, one per line (optionally <span className="font-mono">date, value</span> to enable the dated trend). Target mean/SD are your assay&apos;s established values; leave blank to use this series&apos; own mean/SD — the result says which.</p>
          <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)]">
            <div className="space-y-3">
              <label className="block text-sm font-medium">Control values
                <textarea aria-label="Control values, one per line" className={`${input} mt-1 w-full py-2 font-mono`} rows={8} value={controls} onChange={e => setControls(e.target.value)} placeholder={'100.2\n99.8\n101.1'} /></label>
              <div className="flex gap-2">
                <input aria-label="Target mean" className={`${input} min-w-0 flex-1`} type="number" step="any" value={tMean} onChange={e => setTMean(e.target.value)} placeholder="Target mean" />
                <input aria-label="Target SD" className={`${input} min-w-0 flex-1`} type="number" step="any" value={tSD} onChange={e => setTSD(e.target.value)} placeholder="Target SD" />
              </div>
              <button className={`${primary} w-full`} disabled={busy || controlRows.length < 2}
                onClick={async () => {
                  const params: Record<string, unknown> = { controls: controlRows.map(r => ({ value: r.value, ...(r.date ? { timestamp: r.date } : {}) })) };
                  if (tMean !== '') params.targetMean = Number(tMean);
                  if (tSD !== '') params.targetSD = Number(tSD);
                  const r = await act('qcAnalysis', params); if (r) setQc(r);
                }}>Evaluate Westgard ({controlRows.length} controls)</button>
              <button className={`${btn} w-full`} disabled={busy || controlRows.filter(r => r.date).length < 2}
                onClick={async () => {
                  const params: Record<string, unknown> = { points: controlRows.filter(r => r.date).map(r => ({ date: r.date, value: r.value })) };
                  if (tMean !== '') params.targetMean = Number(tMean);
                  if (tSD !== '') params.targetSD = Number(tSD);
                  const r = await act('qc-trend', params); if (r) setTrend(r);
                }}>Dated trend (qc-trend)</button>
              {controlRows.filter(r => r.date).length < 2 && <p className="text-xs text-stone-500">Trend needs at least 2 dated lines (<span className="font-mono">2026-12-20, 100.2</span>) — dates are never invented.</p>}
            </div>
            <div>
              {!qc && !trend && <p className="py-14 text-center text-sm text-stone-500">No QC evaluation yet. The Levey–Jennings chart plots only values you enter.</p>}
              {qc && (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={qc.inControl ? chip : 'inline-flex items-center rounded-full bg-red-50 border border-red-200 text-red-800 px-2 py-0.5 text-[11px] font-semibold'}>
                      {qc.inControl ? 'In control — no Westgard rejection' : `Out of control — ${qc.rejectCount} rejection(s)`}</span>
                    <span className={chipAmber}>{qc.warningCount} warning(s)</span>
                    <ComputedChip from={`${qc.statistics.n} entered controls`} />
                  </div>
                  <LeveyJennings values={controlRows.map(r => r.value)} mean={qc.statistics.targetMean} sd={qc.statistics.targetSD} />
                  <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                    {[['Mean', qc.statistics.mean], ['SD', qc.statistics.sd], ['CV', qc.statistics.cv], ['Bias vs target', qc.statistics.bias],
                      ['Target mean', qc.statistics.targetMean], ['Target SD', qc.statistics.targetSD], ['Total allowable error est.', qc.statistics.totalAllowableError], ['n', qc.statistics.n]
                    ].map(([k, v]) => <div key={k as string} className="rounded-lg bg-stone-50 px-3 py-2"><dt className="text-stone-500">{k}</dt><dd className="font-mono font-medium">{v}</dd></div>)}
                  </dl>
                  <p className="mt-2 text-xs text-stone-500">z = (value − target mean) / target SD. Rules checked: 1-2s, 1-3s, 2-2s, R-4s, 4-1s, 10-x.</p>
                  {qc.westgardViolations.length > 0 && (
                    <ul className="mt-2 space-y-1 text-sm">{qc.westgardViolations.map((v: any, i: number) => (
                      <li key={i}><span className={v.severity === 'reject' ? chipAmber : chipStone}>{v.rule} · {v.severity}</span>
                        <span className="ml-2 font-mono text-stone-600">{v.index != null ? `control #${v.index + 1} = ${v.value} (z ${v.zScore})` : `controls ${(v.indices || []).map((x: number) => `#${x + 1}`).join(', ')}`}</span></li>))}</ul>
                  )}
                </>
              )}
              {trend && (
                <div className="mt-4 rounded-xl border border-stone-200 p-4">
                  <p className="flex flex-wrap gap-2 font-medium">Dated trend <span className={chip}>{trend.n} dated points</span>
                    <span className={trend.inControl ? chip : chipAmber}>{trend.inControl ? 'in control' : `${trend.outOfControlCount} out-of-control`}</span></p>
                  <p className="mt-1 font-mono text-sm">mean {trend.controlLimits.mean} · SD {trend.controlLimits.sd} · ±2s [{trend.controlLimits.minus2sd}, {trend.controlLimits.plus2sd}] · ±3s [{trend.controlLimits.minus3sd}, {trend.controlLimits.plus3sd}]</p>
                  {trend.auditTrail.length === 0 ? <p className="mt-1 text-sm text-stone-500">No 1-2s warnings or 1-3s rejections in the audit trail.</p>
                    : <ul className="mt-1 space-y-1 text-sm">{trend.auditTrail.map((a: any, i: number) => <li key={i} className="font-mono">{a.date} · {a.value} · z {a.zScore} · {a.event}</li>)}</ul>}
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {tool === 'design' && (
        <section className={`${card} p-5`} aria-label="Experiment design">
          <h2 className="text-xl font-semibold">Experiment design — factorial</h2>
          <p className="mt-1 text-sm text-stone-500">One factor per line as <span className="font-mono">Name: level, level</span>. The run sheet and degrees of freedom are computed from your factors — run order is the design order, shuffle before you run if your SOP requires randomisation.</p>
          <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)]">
            <div className="space-y-3">
              <label className="block text-sm font-medium">Factors
                <textarea aria-label="Factors, name colon levels per line" className={`${input} mt-1 w-full py-2 font-mono`} rows={5} value={factors} onChange={e => setFactors(e.target.value)} placeholder={'Temperature: 60, 80\nTime: 10, 20'} /></label>
              <div className="flex gap-2">
                <select aria-label="Design type" className={input} value={dType} onChange={e => setDType(e.target.value)}>
                  <option value="full-factorial">Full factorial</option><option value="fractional">Fractional (half)</option><option value="randomized-block">Randomized block</option>
                </select>
                <input aria-label="Replicates" className={`${input} w-28`} type="number" min="1" max="20" value={reps} onChange={e => setReps(e.target.value)} />
              </div>
              <button className={`${primary} w-full`} disabled={busy || !factors.trim()}
                onClick={async () => {
                  const fs = factors.split('\n').map(l => l.trim()).filter(Boolean).map(l => {
                    const [name, rest] = l.split(':');
                    return { name: (name || '').trim(), levels: (rest || '').split(',').map(s => s.trim()).filter(Boolean) };
                  }).filter(f => f.name && f.levels.length);
                  const r = await act('design-experiment', { factors: fs, type: dType, replicates: Math.max(1, Number(reps) || 1) });
                  if (r) setDesign(r);
                }}>Generate run sheet</button>
            </div>
            <div>
              {!design && <p className="py-14 text-center text-sm text-stone-500">No design yet.</p>}
              {design && (
                <>
                  <div className="flex flex-wrap gap-2"><span className={chip}>{design.designType}</span>
                    <span className={chip}>{design.totalRuns} runs · {design.replicates} replicate(s)</span>
                    <span className={design.canEstimateError ? chip : chipAmber}>{design.canEstimateError ? 'error df > 0' : 'no error df'}</span>
                    <ComputedChip from={`${design.factors.length} entered factors`} /></div>
                  <p className="mt-2 text-sm text-stone-600">{design.recommendation}. Degrees of freedom — total {design.degreesOfFreedom.total}, main effects {design.degreesOfFreedom.mainEffects}, interactions {design.degreesOfFreedom.interactions}, error {design.degreesOfFreedom.error}.</p>
                  <div className="mt-3 max-h-96 overflow-auto">
                    <table className="w-full text-sm"><thead><tr className="text-left text-stone-500"><th className="pr-3">Run</th>{design.factors.map((f: any) => <th key={f.name} className="pr-3">{f.name}</th>)}<th>Rep/block</th></tr></thead>
                      <tbody>{design.runs.map((r: any) => (
                        <tr key={r.runOrder} className="border-t border-stone-100"><td className="pr-3 font-mono">{r.runOrder}</td>
                          {design.factors.map((f: any) => <td key={f.name} className="pr-3">{String(r[f.name] ?? '—')}</td>)}
                          <td className="font-mono">{r.replicate ?? r.block ?? '—'}</td></tr>))}</tbody></table>
                  </div>
                </>
              )}
            </div>
          </div>
        </section>
      )}

      {tool === 'custody' && (
        <section className={`${card} p-5`} aria-label="Sample custody">
          <h2 className="text-xl font-semibold">Sample tracker — chain of custody</h2>
          <p className="mt-1 text-sm text-stone-500">Add each sample with its custody steps (<span className="font-mono">action, ISO time, operator</span> per line; end with <span className="font-mono">reported</span> when complete). Turnaround and custody completeness are computed from those timestamps — missing operators show as incomplete, never filled in.</p>
          <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
            <form className="space-y-2" onSubmit={e => {
              e.preventDefault();
              const steps = sForm.steps.split('\n').map(l => l.trim()).filter(Boolean).map(l => {
                const [action, timestamp, operator] = l.split(',').map(s => s.trim());
                return { action, timestamp, operator: operator || undefined };
              });
              setSamples(prev => [...prev, { id: sForm.id, type: sForm.type || undefined, receivedAt: sForm.receivedAt || undefined, steps }]);
              setSForm({ id: '', type: '', receivedAt: '', steps: '' });
            }}>
              <input aria-label="Sample id" className={`${input} w-full`} required value={sForm.id} onChange={e => setSForm({ ...sForm, id: e.target.value })} placeholder="Sample id" />
              <div className="flex gap-2">
                <input aria-label="Sample type" className={`${input} min-w-0 flex-1`} value={sForm.type} onChange={e => setSForm({ ...sForm, type: e.target.value })} placeholder="Type (e.g. blood)" />
                <input aria-label="Received at ISO time" className={`${input} min-w-0 flex-1`} value={sForm.receivedAt} onChange={e => setSForm({ ...sForm, receivedAt: e.target.value })} placeholder="Received 2026-12-23T09:00" />
              </div>
              <textarea aria-label="Custody steps, action comma ISO time comma operator" className={`${input} w-full py-2 font-mono`} rows={4} value={sForm.steps} onChange={e => setSForm({ ...sForm, steps: e.target.value })} placeholder={'received, 2026-12-23T09:00, Ada\nanalyzed, 2026-12-23T11:30, Ben\nreported, 2026-12-23T12:00, Ada'} />
              <button className={`${btn} w-full`}>Add sample to batch ({samples.length} added)</button>
              <button type="button" className={`${primary} w-full`} disabled={busy || samples.length === 0}
                onClick={async () => { const r = await act('sampleTracker', { samples }); if (r) setCustody(r); }}>
                Analyze custody</button>
              {samples.length > 0 && <button type="button" className={`${btn} w-full`} onClick={() => { setSamples([]); setCustody(null); }}>Clear batch</button>}
            </form>
            <div>
              {samples.length > 0 && !custody && <p className="text-sm text-stone-500">Batch: {samples.map(s => s.id).join(', ')} — analyze to compute turnaround + custody.</p>}
              {!custody && samples.length === 0 && <p className="py-14 text-center text-sm text-stone-500">No samples entered yet.</p>}
              {custody && (
                <>
                  <div className="flex flex-wrap gap-2">
                    <span className={chip}>{custody.totalSamples} samples · {custody.completedCount} completed · {custody.inProgressCount} in progress</span>
                    <span className={custody.custodyCompliance === 100 ? chip : chipAmber}>custody complete on {custody.custodyCompliance}%</span>
                    <ComputedChip from="entered custody steps" /></div>
                  <p className="mt-2 text-sm text-stone-600">Turnaround (completed only): avg {custody.turnaroundStats.avgMinutes ?? '—'} min · median {custody.turnaroundStats.medianMinutes ?? '—'} min.
                    {custody.commonBottlenecks.length > 0 && <> Common bottleneck: {custody.commonBottlenecks.map((b: any) => `${b.step} ×${b.frequency}`).join('; ')}.</>}</p>
                  <ul className="mt-3 space-y-2">{custody.samples.map((s: any) => (
                    <li key={s.id} className="rounded-xl border border-stone-200 p-3 text-sm">
                      <span className="font-medium">{s.id}</span> <span className="text-stone-500">{s.type || ''} · {s.status} · {s.stepCount} steps</span>
                      <span className={`ml-2 ${s.chainOfCustodyComplete ? chip : chipAmber}`}>{s.chainOfCustodyComplete ? 'custody complete' : 'custody incomplete'}</span>
                      <p className="mt-1 font-mono text-xs text-stone-600">
                        operators: {s.operators.join(' → ') || 'none recorded'} · turnaround {s.turnaroundMinutes != null ? `${s.turnaroundMinutes} min` : 'not completed'}
                        {s.bottleneck ? ` · slowest leg ${s.bottleneck.from} → ${s.bottleneck.to} (${s.bottleneck.minutes} min)` : ''}</p>
                    </li>))}</ul>
                </>
              )}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
