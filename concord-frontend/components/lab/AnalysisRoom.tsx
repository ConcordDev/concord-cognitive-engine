'use client';
/** Analysis: calibration, control charts, experiment design, custody, instrument files and calculators. Results are computed from what you enter and can be kept as a notebook page. */
import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import css from './bench.module.css';
import { InstrumentData } from './InstrumentData';
import { MissingCause } from '@/components/missing-cause/MissingCause';
import { RealityExplorer } from './RealityExplorer';
import { Calculators } from './bench-tools';
import { KeepAsPage } from './KeepAsPage';
import type { BenchState } from './useBench';
import { chip, chipAmber, chipBad, chipStone, card, input, btn, primary, ComputedChip, ScatterChart, LeveyJennings, parsePairs } from './bench-shared';

type Tool = 'calculators' | 'missing' | 'instrument' | 'calibration' | 'qc' | 'design' | 'custody';
const TOOLS: { id: Tool; label: string }[] = [
  { id: 'calculators', label: 'Calculators' },
  { id: 'missing', label: 'What’s missing?' },
  { id: 'calibration', label: 'Calibration curve' },
  { id: 'instrument', label: 'Instrument file' },
  { id: 'qc', label: 'Control chart' },
  { id: 'design', label: 'Experiment design' },
  { id: 'custody', label: 'Sample custody' },
];

const WESTGARD = [['1-2s', 'One control past 2 SD. A warning: look at the other rules.'], ['1-3s', 'One control past 3 SD. Reject.'], ['2-2s', 'Two in a row past 2 SD on the same side. Reject, and suspect a shift.'], ['R-4s', 'Two in a row more than 4 SD apart. Reject, and suspect random error.'], ['4-1s', 'Four in a row past 1 SD on the same side. A warning of drift.'], ['10-x', 'Ten in a row on the same side of the mean. Reject, and suspect a bias.']];
const DESIGNS = [['Full factorial', 'Every combination. Finds each effect and how factors act together. 3 factors at 2 levels is 8 runs.'], ['Fractional (half)', 'Half the combinations. Fewer runs, but some effects can no longer be told apart. Good for screening.'], ['Randomized block', 'Repeats the set within each block, such as a day or a batch, so the block does not hide the effect.'], ['Repeats', 'Two or more runs of each combination are what let you see the noise.']];
const CUSTODY = [['Received', 'When the sample arrived. Turnaround is counted from here.'], ['Every hand-off', 'What was done, when, and who did it.'], ['Reported', 'The last line. Without it the sample still counts as open.'], ['Gaps', 'A hand-off with no name is shown as a gap. Nothing is filled in for you.']];
const Guide = ({ of, title }: { of: string[][]; title: string }) => <section aria-label={title}><h3 className="mb-2 mt-3">{title}</h3><dl className={css.guide}>{of.map(([k, v]) => [<dt key={k}>{k}</dt>, <dd key={`${k}d`}>{v}</dd>])}</dl></section>;

type Step = { action: string; timestamp?: string; operator?: string };
const Chain = ({ steps }: { steps: Step[] }) => <ol className="my-2 border-l-2 border-[color:var(--edge)]">{steps.map((c, i) => <li key={i} className="py-2 pl-4 text-sm"><span className="font-medium">{c.action}</span> <span className={`${css.num} text-[color:var(--muted)]`}>{c.timestamp?.replace('T', ' ') || 'no time'}</span> <span className={c.operator ? chip : chipAmber}>{c.operator || 'No name, a gap'}</span></li>)}</ol>;
const mins = (m: number) => (m < 120 ? `${Math.round(m)} min` : m < 2880 ? `${+(m / 60).toFixed(1)} hours` : `${+(m / 1440).toFixed(1)} days`);

/** Give every run a random key from the browser's secure source and sort by it, so every order is equally likely. */
const shuffle = <T,>(list: T[]) => {
  const keys = crypto.getRandomValues(new Uint32Array(list.length));
  return list.map((item, i) => ({ item, key: keys[i] })).sort((a, b) => a.key - b.key).map(({ item }) => item);
};

export default function AnalysisRoom({ bench }: { bench: BenchState }) {
  const { act, busy } = bench;
  const [tool, setTool] = useState<Tool>('calculators');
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
  const typed = factors.split('\n').map(l => { const [name = '', rest = ''] = l.split(':'); return { name: name.trim(), levels: rest.split(',').map(x => x.trim()).filter(Boolean) }; }).filter(f => f.name && f.levels.length);
  const repeats = Math.min(20, Math.max(1, Math.round(Number(reps)) || 1));
  const combos = typed.reduce((n, f) => n * f.levels.length, typed.length ? 1 : 0);
  const kept = typed.reduce(([even, odd], f) => { const o = Math.floor(f.levels.length / 2), e = f.levels.length - o; return [even * e + odd * o, even * o + odd * e]; }, [1, 0])[0];
  const runCount = (dType === 'fractional' && combos > 4 ? kept : combos) * repeats;
  // custody
  const [samples, setSamples] = useState<any[]>([]);
  const [sForm, setSForm] = useState({ id: '', type: '', receivedAt: '', steps: '' });
  const [custody, setCustody] = useState<any>(null);

  const chain = sForm.steps.split('\n').map(l => l.trim()).filter(Boolean).map(l => { const [action, timestamp, operator] = l.split(',').map(x => x.trim()); return { action, timestamp, operator: operator || undefined }; });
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
    <>
      <div className={css.bar}><div className={css.tabs} role="tablist" aria-label="Analysis tools">
        {TOOLS.map(t => <button key={t.id} role="tab" aria-selected={tool === t.id} onClick={() => setTool(t.id)} className={css.tab}>{t.label}</button>)}
      </div></div>
      <div className={css.full}>
      {tool === 'calculators' && <Calculators act={act} busy={busy} />}
      {tool === 'missing' && <MissingCause look="light" files={bench.runs.filter(r => r.kind !== 'protocol' && r.records?.length).map(r => ({ id: r.id, name: r.name, columns: r.headers || [], rows: r.records! }))}
        keep={(title, body) => <KeepAsPage act={act} busy={busy} title={title} body={body} />} />}
      {tool === 'instrument' && <InstrumentData bench={bench} />}
      {tool === 'calibration' && (
        <section className={card} aria-label="Calibration curve">
          <h2>Calibration curve</h2>
          <p className="mt-1 text-sm text-[color:var(--muted)]">One standard per line: <span className={css.num}>concentration, response</span>.</p>
          <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
            <div className="space-y-3">
              <label className="block text-sm font-medium">Standards
                <textarea aria-label="Standards, concentration comma response per line" className={`${input} mt-1 w-full py-2 ${css.num}`} rows={7} value={standards} onChange={e => setStandards(e.target.value)} placeholder={'0, 0.012\n1, 0.118\n2, 0.231'} /></label>
              <label className="block text-sm font-medium">Unknowns <span className="font-normal text-[color:var(--muted)]">(optional: name, response)</span>
                <textarea aria-label="Unknowns, id comma response per line" className={`${input} mt-1 w-full py-2 ${css.num}`} rows={3} value={unknowns} onChange={e => setUnknowns(e.target.value)} placeholder={'sample-A, 0.174'} /></label>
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
                  }}>{busy ? <Loader2 className="inline h-4 w-4 animate-spin" /> : null} Fit {stdPts.length} standards</button>
              </div>
              {stdPts.length < 2 && <p className="text-xs text-[color:var(--muted)]">A fit needs at least 2 standards.</p>}
            </div>
            <div>
              {!cal && <ScatterChart points={stdPts.map(p => ({ x: p.concentration, y: p.response }))} xLabel="concentration (your units)" yLabel="response" height={420} />}
              {cal && (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`${css.num} text-lg font-semibold`}>{cal.equation}</span>
                    <span className={chip}>R² {cal.rSquared} · {cal.fitQuality}</span>
                    <ComputedChip from={`${stdPts.length} entered standards`} />
                  </div>
                  <div className="my-2"><KeepAsPage act={act} busy={busy} title={`Calibration, ${cal.equation}`} body={[`Fit: ${cal.model}, ${cal.equation}, R² ${cal.rSquared}`, '', 'Standards (concentration, response):', ...stdPts.map(p => `${p.concentration}, ${p.response}`), ...(cal.unknownResults.length ? ['', 'Unknowns:', ...cal.unknownResults.map((u: any) => `${u.id}: response ${u.response}, concentration ${u.computedConcentration ?? 'not solvable'}${u.withinRange ? '' : ' (outside the standards)'}`)] : [])].join('\n')} /></div>
                  <ScatterChart points={stdPts.map(p => ({ x: p.concentration, y: p.response }))} fit={fitPts} xLabel="concentration (your units)" yLabel="response" height={420} />
                  <p className="text-xs text-[color:var(--muted)]">{cal.limits?.lod != null ? `Detection limit ${cal.limits.lod}, quantification limit ${cal.limits.loq}.` : 'Detection limits need a zero standard and a linear fit.'}</p>
                  <div className="mt-3 grid gap-4 md:grid-cols-2">
                    <table className="w-full text-sm"><caption className="pb-1 text-left font-medium">Back-calculated standards</caption>
                      <thead><tr className="text-left text-[color:var(--muted)]"><th>Conc.</th><th>Response</th><th>Back-calc</th><th>Error %</th></tr></thead>
                      <tbody>{cal.standardResiduals.map((r: any, i: number) => (
                        <tr key={i} className={`${css.num} border-t border-[color:var(--rule)]`}><td>{r.concentration}</td><td>{r.response}</td><td>{r.backCalculated ?? '—'}</td><td>{r.errorPercent ?? '—'}</td></tr>))}</tbody></table>
                    <div>
                      <p className="pb-1 font-medium">Unknowns</p>
                      {cal.unknownResults.length === 0 && <p className="text-sm text-[color:var(--muted)]">None entered.</p>}
                      <ul className="space-y-1 text-sm">{cal.unknownResults.map((u: any) => (
                        <li key={u.id} className="flex flex-wrap gap-2"><span className="font-medium">{u.id}</span>
                          <span className={css.num}>response {u.response} → {u.computedConcentration ?? 'not solvable'}</span>
                          {u.computedConcentration != null && (u.withinRange ? <span className={chip}>within standard range</span> : <span className={chipAmber}>outside your standards</span>)}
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
        <section className={card} aria-label="Quality control">
          <h2>Control chart (Westgard rules)</h2>
          <p className="mt-1 text-sm text-[color:var(--muted)]">One control per line, as <span className={css.num}>value</span> or <span className={css.num}>date, value</span>. Give your assay&apos;s own target mean and SD, or leave them blank to use the mean and SD of these values.</p>
          <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)]">
            <div className="space-y-3">
              <label className="block text-sm font-medium">Control values
                <textarea aria-label="Control values, one per line" className={`${input} mt-1 w-full py-2 ${css.num}`} rows={8} value={controls} onChange={e => setControls(e.target.value)} placeholder={'100.2\n99.8\n101.1'} /></label>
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
                }}>Check {controlRows.length} controls</button>
              <button className={`${btn} w-full`} disabled={busy || controlRows.filter(r => r.date).length < 2}
                onClick={async () => {
                  const params: Record<string, unknown> = { points: controlRows.filter(r => r.date).map(r => ({ date: r.date, value: r.value })) };
                  if (tMean !== '') params.targetMean = Number(tMean);
                  if (tSD !== '') params.targetSD = Number(tSD);
                  const r = await act('qc-trend', params); if (r) setTrend(r);
                }}>Trend over time</button>
              {controlRows.filter(r => r.date).length < 2 && <p className="text-xs text-[color:var(--muted)]">A trend needs at least 2 lines with dates, like <span className={css.num}>2026-12-20, 100.2</span>.</p>}
            </div>
            <div>
              {!qc && !trend && <><LeveyJennings values={[]} mean={0} sd={1} /><Guide of={WESTGARD} title="The rules it checks" /></>}
              {qc && (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={qc.inControl ? chip : chipBad}>
                      {qc.inControl ? 'In control' : `Out of control: ${qc.rejectCount} ${qc.rejectCount === 1 ? 'rule' : 'rules'} broken`}</span>
                    <span className={chipAmber}>{qc.warningCount} {qc.warningCount === 1 ? 'warning' : 'warnings'}</span>
                    <ComputedChip from={`${qc.statistics.n} entered controls`} />
                  </div>
                  <div className="my-2"><KeepAsPage act={act} busy={busy} title={`Control check, ${qc.inControl ? 'in control' : 'out of control'}`} body={[`${qc.inControl ? 'In control' : 'Out of control'}: ${qc.rejectCount} rules broken, ${qc.warningCount} warnings`, `Mean ${qc.statistics.mean}, SD ${qc.statistics.sd}, target ${qc.statistics.targetMean} ± ${qc.statistics.targetSD}`, '', 'Controls:', ...controlRows.map(r => (r.date ? `${r.date}, ${r.value}` : String(r.value)))].join('\n')} /></div>
                  <LeveyJennings values={controlRows.map(r => r.value)} mean={qc.statistics.targetMean} sd={qc.statistics.targetSD} />
                  <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                    {[['Mean', qc.statistics.mean], ['SD', qc.statistics.sd], ['CV', qc.statistics.cv], ['Bias vs target', qc.statistics.bias],
                      ['Target mean', qc.statistics.targetMean], ['Target SD', qc.statistics.targetSD], ['Total allowable error est.', qc.statistics.totalAllowableError], ['n', qc.statistics.n]
                    ].map(([k, v]) => <div key={k as string} className="rounded-lg bg-[color:var(--wash)] px-3 py-2"><dt className="text-[color:var(--muted)]">{k}</dt><dd className={`${css.num} font-medium`}>{v}</dd></div>)}
                  </dl>
                  <p className="mt-2 text-xs text-[color:var(--muted)]">z = (value − target mean) / target SD. Rules checked: 1-2s, 1-3s, 2-2s, R-4s, 4-1s, 10-x.</p>
                  {qc.westgardViolations.length > 0 && (
                    <ul className="mt-2 space-y-1 text-sm">{qc.westgardViolations.map((v: any, i: number) => (
                      <li key={i}><span className={v.severity === 'reject' ? chipAmber : chipStone}>{v.rule} · {v.severity}</span>
                        <span className={`${css.num} ml-2 text-[color:var(--muted)]`}>{v.index != null ? `control #${v.index + 1} = ${v.value} (z ${v.zScore})` : `controls ${(v.indices || []).map((x: number) => `#${x + 1}`).join(', ')}`}</span></li>))}</ul>
                  )}
                </>
              )}
              {trend && (
                <div className="mt-4 rounded-xl border border-[color:var(--line)] p-4">
                  <p className="flex flex-wrap gap-2 font-medium">Dated trend <span className={chip}>{trend.n} dated points</span>
                    <span className={trend.inControl ? chip : chipAmber}>{trend.inControl ? 'in control' : `${trend.outOfControlCount} out-of-control`}</span></p>
                  <p className={`${css.num} mt-1 text-sm`}>mean {trend.controlLimits.mean} · SD {trend.controlLimits.sd} · ±2s [{trend.controlLimits.minus2sd}, {trend.controlLimits.plus2sd}] · ±3s [{trend.controlLimits.minus3sd}, {trend.controlLimits.plus3sd}]</p>
                  {trend.auditTrail.length === 0 ? <p className="mt-1 text-sm text-[color:var(--muted)]">No 1-2s warnings or 1-3s rejections in the audit trail.</p>
                    : <ul className="mt-1 space-y-1 text-sm">{trend.auditTrail.map((a: any, i: number) => <li key={i} className={css.num}>{a.date} · {a.value} · z {a.zScore} · {a.event}</li>)}</ul>}
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {tool === 'design' && (
        <div className={css.stack}>
        <section className={card} aria-label="Experiment design">
          <h2>Experiment design</h2>
          <p className="mt-1 text-sm text-[color:var(--muted)]">One factor per line: <span className={css.num}>Name: level, level</span>. The run sheet covers their combinations. Shuffle the order so drift over the day does not look like an effect.</p>
          <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)]">
            <div className="space-y-3">
              <label className="block text-sm font-medium">Factors
                <textarea aria-label="Factors, name colon levels per line" className={`${input} mt-1 w-full py-2 ${css.num}`} rows={5} value={factors} onChange={e => { setFactors(e.target.value); setDesign(null); }} placeholder={'Temperature: 60, 80\nTime: 10, 20'} /></label>
              <div className="flex gap-2">
                <label className="min-w-0 flex-1 text-sm font-medium">Design<select className={`${input} mt-1 w-full`} value={dType} onChange={e => { setDType(e.target.value); setDesign(null); }}>
                  <option value="full-factorial">Full factorial</option><option value="fractional">Fractional (half)</option><option value="randomized-block">Randomized block</option>
                </select></label>
                <label className="text-sm font-medium">Times each<input className={`${input} mt-1 block w-24`} type="number" min="1" max="20" value={reps} onChange={e => { setReps(e.target.value); setDesign(null); }} /></label>
              </div>
              <button className={`${primary} w-full`} disabled={busy || !typed.length}
                onClick={async () => {
                  const r = await act('design-experiment', { factors: typed, type: dType, replicates: repeats });
                  if (r) setDesign(r);
                }}>Generate run sheet</button>
            </div>
            <div>
              {!design && (typed.length > 0 ? (
                <section aria-label="Your factors so far">
                  <div className={css.head}><h3>{runCount} {runCount === 1 ? 'run' : 'runs'}</h3><span className="text-sm text-[color:var(--muted)]">{dType === 'fractional' && combos > 4 ? `half of ${combos} combinations` : `${combos} ${combos === 1 ? 'combination' : 'combinations'}`}{repeats > 1 ? `, ${repeats} times over` : ''}</span></div>
                  <table className="mt-2 w-full text-sm"><thead><tr className="text-left text-[color:var(--muted)]"><th className="w-1/3">Factor</th><th>Levels it will be tried at</th></tr></thead>
                    <tbody>{typed.map((f, i) => <tr key={i} className="border-t border-[color:var(--line)]"><td className="py-2.5 pr-3 font-medium">{f.name}</td><td className="py-2.5"><span className="flex flex-wrap gap-1.5">{f.levels.map((l, k) => <span key={k} className={chipStone}>{l}</span>)}{f.levels.length < 2 && <span className="text-[color:var(--warn)]">needs a second level to compare</span>}</span></td></tr>)}</tbody></table>
                  {repeats < 2 && <p className="mt-3 text-sm text-[color:var(--muted)]">One of each leaves little to judge noise by. Two of each makes {runCount * 2} runs.</p>}
                </section>) : null)}
              {!design && <Guide of={DESIGNS} title="Which design" />}
              {design && (
                <>
                  <div className="flex flex-wrap gap-2"><span className={chip}>{design.designType}</span>
                    <span className={chip}>{design.totalRuns} runs, {design.replicates} of each</span>
                    <span className={design.canEstimateError ? chip : chipAmber}>{design.canEstimateError ? 'Noise can be estimated' : 'Noise cannot be estimated without repeats'}</span>
                    <ComputedChip from={`${design.factors.length} entered factors`} /></div>
                  <p className="mt-2 text-sm text-[color:var(--muted)]">{design.recommendation}. Degrees of freedom: total {design.degreesOfFreedom.total}, main effects {design.degreesOfFreedom.mainEffects}, interactions {design.degreesOfFreedom.interactions}, error {design.degreesOfFreedom.error}.</p>
                  <div className={`${css.head} mt-3`}><button className={btn} onClick={() => setDesign({ ...design, shuffled: true, runs: shuffle(design.runs).map((r: any, i: number) => ({ ...r, runOrder: i + 1 })) })}>Shuffle the order</button><KeepAsPage act={act} busy={busy} title={`Run sheet, ${design.totalRuns} runs`} body={[`${design.designType}, ${design.shuffled ? 'shuffled' : 'design order'}`, '', ['Run', ...design.factors.map((f: any) => f.name), 'Rep/block'].join(', '), ...design.runs.map((r: any) => [r.runOrder, ...design.factors.map((f: any) => r[f.name]), r.replicate ?? r.block ?? ''].join(', '))].join('\n')} /></div>
                  <div className="mt-3 max-h-96 overflow-auto">
                    <table className="w-full text-sm"><thead><tr className="text-left text-[color:var(--muted)]"><th className="pr-3">Run</th>{design.factors.map((f: any) => <th key={f.name} className="pr-3">{f.name}</th>)}<th>Rep/block</th></tr></thead>
                      <tbody>{design.runs.map((r: any) => (
                        <tr key={r.runOrder} className="border-t border-[color:var(--rule)]"><td className={`${css.num} pr-3`}>{r.runOrder}</td>
                          {design.factors.map((f: any) => <td key={f.name} className="pr-3">{String(r[f.name] ?? '—')}</td>)}
                          <td className={css.num}>{r.replicate ?? r.block ?? '—'}</td></tr>))}</tbody></table>
                  </div>
                </>
              )}
            </div>
          </div>
        </section>
        <RealityExplorer bench={bench} />
        </div>
      )}

      {tool === 'custody' && (
        <section className={card} aria-label="Sample custody">
          <h2>Sample custody</h2>
          <p className="mt-1 text-sm text-[color:var(--muted)]">One hand-off per line: <span className={css.num}>action, time, person</span>. End with <span className={css.num}>reported</span>. A hand-off with no name counts as a gap.</p>
          <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
            <form className="space-y-2" onSubmit={e => {
              e.preventDefault();
              setCustody(null); setSamples(prev => [...prev, { id: sForm.id, type: sForm.type || undefined, receivedAt: sForm.receivedAt || undefined, steps: chain }]);
              setSForm({ id: '', type: '', receivedAt: '', steps: '' });
            }}>
              <label className="block text-sm font-medium">Sample id<input className={`${input} mt-1 w-full`} required value={sForm.id} onChange={e => setSForm({ ...sForm, id: e.target.value })} /></label>
              <div className="flex gap-2">
                <label className="min-w-0 flex-1 text-sm font-medium">Type<input className={`${input} mt-1 w-full`} value={sForm.type} onChange={e => setSForm({ ...sForm, type: e.target.value })} placeholder="soil, water" /></label>
                <label className="min-w-0 flex-1 text-sm font-medium">Received<input type="datetime-local" className={`${input} mt-1 w-full`} value={sForm.receivedAt} onChange={e => setSForm({ ...sForm, receivedAt: e.target.value })} /></label>
              </div>
              <label className="block text-sm font-medium">Hand-offs<textarea className={`${input} mt-1 w-full py-2 ${css.num}`} rows={7} value={sForm.steps} onChange={e => setSForm({ ...sForm, steps: e.target.value })} placeholder={'received, 2026-12-23T09:00, Ada\nanalyzed, 2026-12-23T11:30, Ben\nreported, 2026-12-23T12:00, Ada'} /></label>
              <button className={`${btn} w-full`}>Add sample</button>
              <button type="button" className={`${primary} w-full`} disabled={busy || samples.length === 0}
                onClick={async () => { const r = await act('sampleTracker', { samples }); if (r) setCustody(r); }}>
                Check custody</button>
              {samples.length > 0 && <button type="button" className={`${btn} w-full`} onClick={() => { setSamples([]); setCustody(null); }}>Clear batch</button>}
            </form>
            <div>
              {!custody && chain.length > 0 && (
                <section aria-label="The chain so far" className="mb-4"><h3 className="mb-2">{sForm.id || 'This sample'}, {chain.length} {chain.length === 1 ? 'hand-off' : 'hand-offs'}</h3>
                  <Chain steps={chain} />
                </section>)}
              {samples.length > 0 && !custody && <p className="text-sm text-[color:var(--muted)]">Ready to check: {samples.map(s => s.id).join(', ')}.</p>}
              {!custody && <Guide of={CUSTODY} title="What a complete chain has" />}
              {custody && (
                <>
                  <div className="flex flex-wrap gap-2">
                    <span className={chip}>{custody.totalSamples} {custody.totalSamples === 1 ? 'sample' : 'samples'}, {custody.completedCount} reported</span>
                    <span className={custody.custodyCompliance === 100 ? chip : chipAmber}>{custody.samples.filter((x: any) => x.chainOfCustodyComplete).length} of {custody.totalSamples} with no gaps</span>
                    <ComputedChip from="entered custody steps" /></div>
                  <p className="mt-2 text-sm text-[color:var(--muted)]">{custody.turnaroundStats.avgMinutes != null ? `Received to reported takes ${mins(custody.turnaroundStats.avgMinutes)} on average, ${mins(custody.turnaroundStats.medianMinutes)} at the median.` : 'Give a received time and a reported line to see how long a sample takes.'}</p>
                  <div className="mt-2"><KeepAsPage act={act} busy={busy} title={`Custody, ${custody.samples.map((x: any) => x.id).join(', ')}`} body={custody.samples.map((x: any) => [`${x.id}${x.type ? ` (${x.type})` : ''}: ${x.chainOfCustodyComplete ? 'no gaps' : 'has gaps'}`, ...(samples.find(y => y.id === x.id)?.steps || []).map((c: Step) => `- ${c.action}, ${c.timestamp || 'no time'}, ${c.operator || 'no name'}`)].join('\n')).join('\n\n')} /></div>
                  <ul>{custody.samples.map((x: any, i: number) => (
                    <li key={`${x.id}-${i}`} className="mt-4 border-t border-[color:var(--line)] pt-4 text-sm">
                      <div className={css.head}><h3>{x.id}{x.type ? `, ${x.type}` : ''}</h3><span className={x.chainOfCustodyComplete ? chip : chipAmber}>{x.chainOfCustodyComplete ? 'No gaps' : 'Has gaps'}</span></div>
                      <Chain steps={samples[i]?.steps || []} />
                      <p className="text-[color:var(--muted)]">{[x.turnaroundMinutes != null && `${mins(x.turnaroundMinutes)} from received to reported.`, x.bottleneck && `Longest wait: ${x.bottleneck.from} to ${x.bottleneck.to}, ${mins(x.bottleneck.minutes)}.`].filter(Boolean).join(' ')}</p>
                    </li>))}</ul>
                </>
              )}
            </div>
          </div>
        </section>
      )}
      </div>
    </>
  );
}
