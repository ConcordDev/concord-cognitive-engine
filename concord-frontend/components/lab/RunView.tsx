'use client';
/** One run of a protocol: the step in hand, its reading, the curve, and what happens to the result. */
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Check, Loader2, TriangleAlert } from 'lucide-react';
import css from './bench.module.css';
import { ScatterChart, chipAmber, chipStone } from './bench-shared';
import { SafetyInterlocks } from './bench-tools';
import { endpointOf } from './endpoint';
import type { BenchState, Run, Step } from './useBench';

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** Time on this step, counted from when the last one was recorded on the server. */
function StepClock({ since, minutes }: { since: string; minutes: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const spent = Math.max(0, (now - Date.parse(since)) / 1000), over = spent > minutes * 60;
  if (spent > 12 * 3600) return <p className={css.small}>Planned time {minutes} min</p>;
  return <p className={css.readout} data-over={over || undefined} role="timer" aria-label="Time on this step">{clock(spent)}<small>{over ? `over the planned ${minutes} min` : `of ${minutes}:00`}</small></p>;
}

function StepLine({ step, now, run, bench }: { step: Step; now: boolean; run: Run; bench: BenchState }) {
  const [fix, setFix] = useState<{ reading: string; reason: string } | null>(null);
  return (
    <li className={css.step} aria-current={now ? 'step' : undefined}>
      <span className={css.num}>{step.order}</span> {step.text}
      {step.reading && <span className={`${css.num} block`} style={{ color: 'var(--ink)' }}>{step.reading}</span>}
      {step.amended?.map((a) => <span key={a.at} className={`${css.small} block`}><s className={css.num}>{a.was}</s> {a.reason}</span>)}
      {step.skipped && <span className={`${css.small} block`}>Skipped: {step.skipReason}</span>}
      {step.finding && <span className={`block ${step.agrees ? '' : css.warn}`} style={{ fontSize: 13 }}>{step.finding}</span>}
      {step.done && !run.pageId && !fix && <button className={css.link} style={{ fontSize: 13 }} onClick={() => setFix({ reading: step.reading || '', reason: '' })}>{step.reading ? 'Correct' : 'Add reading'}<span className="sr-only"> step {step.order}</span></button>}
      {fix && (
        <form className="mt-1 grid gap-1.5" onSubmit={async (e) => { e.preventDefault(); if (await bench.act('run-amend-reading', { runId: run.id, order: step.order, ...fix }, 'Reading corrected. The first one stays on the record.')) setFix(null); }}>
          <input aria-label="Right reading" className={css.field} required value={fix.reading} onChange={(e) => setFix({ ...fix, reading: e.target.value })} placeholder="Reading" />
          <input aria-label="Why it changed" className={css.field} required value={fix.reason} onChange={(e) => setFix({ ...fix, reason: e.target.value })} placeholder="Why it changed" />
          <span className={css.head}><button className={css.button} disabled={bench.busy}>Save</button><button type="button" className={css.link} onClick={() => setFix(null)}>Cancel</button></span>
        </form>
      )}
    </li>
  );
}

function Curve({ run, bench }: { run: Run; bench: BenchState }) {
  const points = run.points || [];
  const kept = points.filter((p) => !p.struck);
  const [x, setX] = useState(''), [y, setY] = useState('');
  const [xLabel, setXLabel] = useState(run.axes?.x || 'Volume added (mL)'), [yLabel, setYLabel] = useState(run.axes?.y || 'pH');
  const end = endpointOf(points);
  const send = (params: Record<string, unknown>) => bench.act('run-log-point', { runId: run.id, ...params });
  return (
    <section className={css.card} aria-label="Curve">
      <div className={css.head}><h3>Curve</h3>{end.found && <span className={`${css.chip} ${css.num}`}>Endpoint {end.x}</span>}<span className={`${css.small} ${css.push}`}>{kept.length} {kept.length === 1 ? 'point' : 'points'}</span></div>
      {(kept.length > 0 || !run.pageId) && <ScatterChart points={kept} crossed={points.filter((p) => p.struck)} mark={end.found ? { x: end.x, label: String(end.x) } : undefined} xLabel={run.axes?.x || xLabel} yLabel={run.axes?.y || yLabel} />}
      <p className={`${css.small} mt-1`}>{end.found ? `Steepest change, between ${end.between[0]} and ${end.between[1]}, refined where the second derivative crosses zero.` : kept.length ? end.why : 'For a titration, log each volume and pH as you go. The endpoint is worked out from your points.'}</p>
      {!run.pageId && (
        <form className={`${css.form} mt-3`} onSubmit={async (e) => { e.preventDefault(); if (await send({ x, y, xLabel, yLabel })) { setX(''); setY(''); (document.getElementById('curve-x') as HTMLInputElement | null)?.focus(); } }}>
          {!points.length && <><label className={css.label}>Across<input className={css.field} maxLength={60} value={xLabel} onChange={(e) => setXLabel(e.target.value)} /></label><label className={css.label}>Up<input className={css.field} maxLength={60} value={yLabel} onChange={(e) => setYLabel(e.target.value)} /></label></>}
          <label className={css.label}>{run.axes?.x || xLabel || 'x'}<input id="curve-x" className={`${css.field} ${css.num}`} required inputMode="decimal" value={x} onChange={(e) => setX(e.target.value)} /></label>
          <label className={css.label}>{run.axes?.y || yLabel || 'y'}<input className={`${css.field} ${css.num}`} required inputMode="decimal" value={y} onChange={(e) => setY(e.target.value)} /></label>
          <button className={css.button} disabled={bench.busy || !x.trim() || !y.trim()}>Log point</button>
        </form>
      )}
      {points.length > 0 && (
        <details className="mt-2"><summary className={css.link}>All points</summary>
          <ul className="mt-1 flex flex-wrap gap-1.5">{points.map((p, i) => <li key={i}><button className={`${chipStone} ${css.num}`} style={{ minHeight: 36, textDecoration: p.struck ? 'line-through' : undefined }} disabled={bench.busy || !!run.pageId} title={p.struck ? 'Count this point again' : 'Cross this point out'} onClick={() => void send({ strike: i })}>{p.x}, {p.y}</button></li>)}</ul>
          <p className={`${css.small} mt-1`}>Press a point to cross it out. It stays on the record.</p></details>
      )}
    </section>
  );
}

function StockUsed({ run, bench }: { run: Run; bench: BenchState }) {
  const [item, setItem] = useState(''), [amount, setAmount] = useState('');
  const chosen = bench.items.find((i) => i.id === item);
  return (
    <section className={css.card} aria-label="Stock used">
      <h3>Stock used</h3>
      <ul className={css.lines}>{(run.used || []).map((u, i) => <li key={i} className="flex flex-wrap items-baseline gap-2 text-[14px]"><b className={css.num}>{u.amount} {u.unit}</b>{u.name}{u.lot && <span className={css.small}>lot {u.lot}</span>}</li>)}</ul>
      {!run.pageId && (bench.items.length ? (
        <form className="mt-2 grid grid-cols-1 gap-2" onSubmit={async (e) => { e.preventDefault(); if (await bench.act('run-use-stock', { runId: run.id, itemId: item, amount: Number(amount) }, `${amount} ${chosen?.unit || ''} taken from ${chosen?.name || 'stock'}.`)) setAmount(''); }}>
          <select aria-label="Stock item" className={`${css.field} w-full`} required value={item} onChange={(e) => setItem(e.target.value)}><option value="">Choose from stock</option>{bench.items.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.quantity} {i.unit} left)</option>)}</select>
          <span className="flex gap-2"><input aria-label={`Amount used${chosen ? ` in ${chosen.unit}` : ''}`} className={`${css.field} ${css.num} min-w-0 flex-1`} required inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={chosen ? `Amount in ${chosen.unit}` : 'Amount'} /><button className={css.button} disabled={bench.busy || !item || !amount.trim()}>Take</button></span>
        </form>
      ) : <p className={`${css.muted} mt-1`}>Add reagents under Samples and each one you use here is traced to its lot.</p>)}
    </section>
  );
}

export function RunView({ run, bench, onBack, onOpenPage }: { run: Run; bench: BenchState; onBack: () => void; onOpenPage: (id: string) => void }) {
  const { act, busy } = bench;
  const [reading, setReading] = useState(''), [reason, setReason] = useState<string | null>(null), [problems, setProblems] = useState<{ step: number; why: string }[]>([]);
  const finished = run.status === 'completed';
  const step = finished ? null : run.steps[(run.currentStep || 1) - 1];
  const done = run.steps.filter((s) => s.done || s.skipped).length;
  const fromDesign = run.sourceLink?.product === 'conkay';
  const sent = run.steps.filter((s) => s.finding);
  const record = async () => { if (await act('protocol-run-step', { runId: run.id, action: 'complete', reading })) setReading(''); };

  return (
    <div className={css.run}>
      <div className={css.stack}>
        <section className={css.card} aria-label="Protocol step runner">
          <div className={css.head}>
            <button className={css.link} onClick={onBack}><ArrowLeft className="h-4 w-4" />Protocols</button>
            <span className={css.muted}>{run.protocolName || run.name}, version {run.protocolVersion}</span>
            <span className={`${css.num} ${css.small} ${css.push}`}>{done} of {run.steps.length} done</span>
          </div>
          {(run.warnings || []).map((w) => <p key={w} className={`${css.note} ${css.warn} mt-3`}><TriangleAlert /><span>{w}</span></p>)}
          <div className={`${css.runner} mt-4`}>
            <ol className={css.burette} style={{ '--left': 1 - done / run.steps.length } as React.CSSProperties} aria-label="Steps">
              {run.steps.map((s) => <StepLine key={s.order} step={s} now={step?.order === s.order} run={run} bench={bench} />)}
            </ol>
            <div className={`${css.stack} ${css.first} content-start`} aria-live="polite">
              {step ? (
                <>
                  <p className={css.head}><span className={css.muted}>Step {step.order} of {run.steps.length}</span>{step.critical && <span className={chipAmber}>Critical</span>}</p>
                  <h2 className={css.now}>{step.text}</h2>
                  {!!step.durationMinutes && run.stepStartedAt && <div><StepClock key={step.order} since={run.stepStartedAt} minutes={step.durationMinutes} /></div>}
                  {step.why && <details className={css.why} open={step.critical}><summary>Why this step</summary><p>{step.why}</p></details>}
                  <form className={css.stack} style={{ gap: 10 }} onSubmit={(e) => { e.preventDefault(); void record(); }}>
                    <label className={css.label}>{step.measure ? `Reading, with its unit (${step.measure.label})` : 'Reading (optional)'}
                      <input key={step.order} className={`${css.field} ${css.num}`} style={{ fontSize: 18, minHeight: 52 }} maxLength={200} value={reading} onChange={(e) => setReading(e.target.value)} placeholder={step.measure ? '4.2 mm' : '19.72 mL'} autoComplete="off" /></label>
                    <button className={`${css.act} ${css.wide}`} style={{ minHeight: 52, fontSize: 16 }} disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : <Check />}{step.measure && !reading.trim() ? 'Done, no reading' : `Record step ${step.order}`}</button>
                  </form>
                  {reason === null ? <button className={css.link} style={{ justifySelf: 'start' }} onClick={() => setReason('')}>Skip this step</button> : (
                    <form className="flex flex-wrap gap-2" onSubmit={async (e) => { e.preventDefault(); if (await act('protocol-run-step', { runId: run.id, action: 'skip', reason })) setReason(null); }}>
                      <input aria-label="Why you are skipping it" className={`${css.field} min-w-[180px] flex-1`} required value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why you are skipping it" />
                      <button className={css.button} disabled={busy || !reason.trim()}>Skip</button><button type="button" className={css.link} onClick={() => setReason(null)}>Cancel</button>
                    </form>
                  )}
                  <p data-testid="lab-compute-disclosure" className={css.small}>You take each reading and type it in. Concord does not control or read any instrument.</p>
                </>
              ) : (
                <>
                  <h2 className={css.now}>All {run.steps.length} steps recorded</h2>
                  {fromDesign && (sent.length
                    ? <p className={css.note}><Check /><span>{sent.filter((s) => s.agrees).length} of {sent.length} readings agree with the design. <Link className="underline" href={`/lenses/conkay?build=${encodeURIComponent(run.sourceLink!.id)}`}>Open it in ConKay</Link>{sent.some((s) => !s.agrees) ? ' to see what would explain the rest.' : '.'}</span></p>
                    : <p className={css.muted}>Send your readings to {run.sourceLink!.name || 'the design'} in ConKay. It compares each one with its prediction. The design itself only changes if you say so there.</p>)}
                  {problems.map((p) => <p key={p.step} className={`${css.note} ${css.warn}`}><TriangleAlert /><span>Step {p.step} was not sent. {p.why}</span></p>)}
                  <div className={css.head}>
                    {fromDesign && !sent.length && <button className={css.act} disabled={busy} onClick={async () => { const r = await act('test-results-to-design', { runId: run.id }); if (r) setProblems(r.problems || []); }}>Send results to ConKay</button>}
                    {run.pageId
                      ? <button className={fromDesign ? css.button : css.act} onClick={() => onOpenPage(run.pageId!)}>Open the notebook page</button>
                      : <button className={fromDesign ? css.button : css.act} disabled={busy} onClick={async () => { const r = await act('run-write-up', { runId: run.id }, 'Written up as a draft. Read it, then sign it.'); if (r?.entry) onOpenPage(r.entry.id); }}>Write up in the notebook</button>}
                  </div>
                </>
              )}
            </div>
          </div>
        </section>
        <Curve key={run.id} run={run} bench={bench} />
      </div>
      <aside className={css.stack}>
        <SafetyInterlocks key={run.id} record={run.safetyChecks || null} busy={busy} locked={!!run.pageId}
          onRecord={(checks) => void act('run-safety', { runId: run.id, checks }, checks.every((c) => c.confirmed) ? 'Safety checks recorded.' : 'Recorded. Some checks are not confirmed.')} />
        <StockUsed run={run} bench={bench} />
      </aside>
    </div>
  );
}
