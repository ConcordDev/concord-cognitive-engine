'use client';

/**
 * OvernightPanel — "Improve overnight" (wild sweep F1). Pick sizes that may
 * change and what matters; ConKay tries versions on the server in small
 * saved steps while you are away. Every number here came back from the
 * overnight actions: tried/passed/failed counts are the run row's real
 * totals, winners are versions that passed the checks we ran, and the
 * starting design is never changed — opening a winner saves a new build.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, MoonStar, Pause, Play, X } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { parseNumberText } from '@/lib/conkay/field-units';
import { cn } from '@/lib/utils';

export interface OvernightVariable { id: string; nodeName: string; label: string; value: string }
export interface OvernightWinner {
  versionId: string; idx: number;
  edits: Array<{ id: string; value: string }>;
  massKg: number | null; costUsd: number | null; worstUtilization: number | null;
  checks: Array<{ check: string; plain?: string; utilization: number }>;
  why: string[]; openedBuildId: string | null; onParetoFront?: boolean;
  uncertainty?: { samples?: number; probabilityAnyNotMet?: { p: number; low: number; high: number; zeroFailures?: boolean }; warnings?: string[]; method?: string; unavailable?: string } | null;
}
export interface OvernightRun {
  id: string; buildId: string; designName: string | null; goal: string; cap: number; seed?: number;
  status: 'running' | 'paused' | 'done' | 'cancelled' | 'failed';
  settings: { variables?: Array<{ id: string; nodeName: string; label: string; min: string; max: string }> };
  original: { feasible: boolean; massKg: number; costUsd: number | null; worstUtilization: number;
    checks: Array<{ check: string; plain?: string; utilization: number }>;
    failing?: Array<{ check: string; plain?: string; utilization: number }> } | null;
  tried: number; passed: number; failed: number;
  failureReasons: Array<{ reason: string; rawReason?: string; count: number; closestUtilization?: number | null }>;
  winners: OvernightWinner[] | null; originalBest: boolean; message: string | null;
  createdAt: number; waiting?: string;
}
interface Prepare {
  designName: string;
  variables: OvernightVariable[];
  maxVariables?: number;
  willNotChange: Array<{ id: string; kind: string; label: string; value: string }>;
  goals: Array<{ id: string; available: boolean; why?: string }>;
  original: { feasible: boolean; massKg: number; costUsd: number | null; worstUtilization: number; checks: number } | null;
  activeRun: OvernightRun | null;
  intensity: string;
}

type LensResult<T> = { data: { ok?: boolean; result?: T; error?: string; message?: string } };
async function act<T>(name: string, params: Record<string, unknown>): Promise<{ ok: boolean; result?: T; message?: string }> {
  try {
    const { data } = (await lensRun('conkay_design', name, params)) as LensResult<T>;
    return data.ok ? { ok: true, result: data.result } : { ok: false, message: data.message || data.error || 'That did not work.' };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}

const SECTION_LABEL = /^(?:thickness|wall|diameter|outside diameter|flange thickness|web thickness|flange width|height|skin thickness|chord|width)$/;
function defaultBounds(value: string): { min: string; max: string } {
  const m = /^(.*?\d[\d./\s-]*?)\s*([a-zA-Z"″'′µ]+)$/.exec(value.trim());
  const n = m ? parseNumberText(m[1]) : null;
  if (!m || n == null || !(n > 0)) return { min: '', max: '' };
  const fmt = (x: number) => String(Number(x.toPrecision(3)));
  return { min: `${fmt(n / 4)} ${m[2]}`, max: `${fmt(n * 4)} ${m[2]}` };
}
const kg = (x: number | null | undefined) => (x != null && Number.isFinite(x) ? `${Number(x.toPrecision(3))} kg` : '—');
const usd = (x: number | null | undefined) => (x != null && Number.isFinite(x) ? `$${x.toFixed(2)}` : 'no estimate');
const pctUse = (x: number | null | undefined) => (x != null && Number.isFinite(x) ? (x * 100 >= 10000 ? 'over 10,000 % of its limit' : `${Math.round(x * 100)} % of its limit`) : '—');
/** Winner sizes are stored in metres; show them in mm when that reads better. */
const fmtSize = (value: string) => {
  const m = /^(-?[\d.]+(?:e[+-]?\d+)?)\s*m$/i.exec(value.trim());
  if (!m) return value;
  const metres = Number(m[1]);
  if (!Number.isFinite(metres)) return value;
  return Math.abs(metres) < 1 ? `${Number((metres * 1000).toPrecision(3))} mm` : `${Number(metres.toPrecision(3))} m`;
};
const GOAL_LABEL: Record<string, string> = { lighter: 'Lighter', cheaper: 'Cheaper', stronger: 'Stronger' };

export function OvernightPanel({ buildId, onOpenBuild }: { buildId: string; onOpenBuild?: (id: string) => void }) {
  const [prep, setPrep] = useState<Prepare | null>(null);
  const [rows, setRows] = useState<Array<{ v: OvernightVariable; on: boolean; min: string; max: string }>>([]);
  const [goal, setGoal] = useState('lighter');
  const [cap, setCap] = useState('300');
  // Displayed run (this design's morning/history) and the owner's one
  // active run are different things: the active run may belong to another
  // design, and clicking history must never lose track of it.
  const [run, setRun] = useState<OvernightRun | null>(null);
  const [activeRun, setActiveRun] = useState<OvernightRun | null>(null);
  const [seed, setSeed] = useState('');
  const [varFilter, setVarFilter] = useState('');
  const [history, setHistory] = useState<OvernightRun[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [opened, setOpened] = useState('');
  const [setupOpen, setSetupOpen] = useState(false);
  const [showAllReasons, setShowAllReasons] = useState(false);
  const pressKey = useRef<string>('');

  const loadHistory = useCallback(async () => {
    const r = await act<{ runs: OvernightRun[] }>('overnight-list', { buildId, limit: 20 });
    const runs = r.ok && Array.isArray(r.result?.runs) ? r.result.runs : [];
    if (r.ok) setHistory(runs);
    return runs;
  }, [buildId]);

  // The parent keys this panel by buildId, so state starts fresh per design.
  useEffect(() => {
    let live = true;
    void (async () => {
      const r = await act<Prepare>('overnight-prepare', { buildId });
      if (!live) return;
      // A reply without the variables list is a failed load, not a crash.
      if (!r.ok || !r.result || !Array.isArray(r.result.variables)) { setError(r.message || 'Overnight runs could not be loaded.'); return; }
      const variables = r.result.variables;
      setPrep(r.result);
      // Default selection respects the server cap: first labelled section
      // sizes up to the max, never a sheet that starts over the limit.
      const maxVars = r.result.maxVariables ?? 8;
      let defaulted = 0;
      setRows(variables.map((v) => {
        const on = SECTION_LABEL.test(v.label) && defaulted < maxVars;
        if (on) defaulted += 1;
        return { v, on, ...defaultBounds(v.value) };
      }));
      const runs = await loadHistory();
      if (!live) return;
      setActiveRun(r.result.activeRun ?? null);
      setRun(r.result.activeRun && r.result.activeRun.buildId === buildId ? r.result.activeRun : runs[0] ?? null);
    })();
    return () => { live = false; };
  }, [buildId, loadHistory]);

  // While a run is going, re-read its real counts. No realtime channel
  // carries overnight status yet (useLensRealtime events are socket
  // domain events; the worker writes rows, it does not emit), so this is
  // a named polling exception: only while a run is running, only in a
  // visible tab, backing off 1.5s → 10s while counts are unchanged and
  // resetting when they move. It polls the ACTIVE run even when history
  // is displayed, so the real run is never lost track of.
  const pollDelay = useRef(1500);
  const lastTried = useRef(-1);
  useEffect(() => {
    const ids = [...new Set([activeRun, run]
      .filter((r): r is OvernightRun => !!r && r.status === 'running')
      .map((r) => r.id))];
    if (!ids.length) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      if (!live) return;
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        for (const id of ids) {
          const r = await act<{ run: OvernightRun }>('overnight-get', { runId: id });
          if (!live || !r.ok || !r.result) continue;
          const fresh = r.result.run;
          if (fresh.tried !== lastTried.current) { lastTried.current = fresh.tried; pollDelay.current = 1500; }
          else pollDelay.current = Math.min(10000, pollDelay.current * 2);
          setActiveRun((prev) => {
            if (prev?.id !== fresh.id) return prev;
            return fresh.status === 'running' || fresh.status === 'paused' ? fresh : null;
          });
          setRun((prev) => (prev?.id === fresh.id ? fresh : prev));
          if (fresh.status !== 'running') void loadHistory();
        }
      }
      if (live) timer = setTimeout(() => { void poll(); }, pollDelay.current);
    };
    timer = setTimeout(() => { void poll(); }, pollDelay.current);
    return () => { live = false; clearTimeout(timer); };
  }, [activeRun?.id, activeRun?.status, run?.id, run?.status, loadHistory]); // eslint-disable-line react-hooks/exhaustive-deps

  const chosen = rows.filter((r) => r.on);
  const maxVariables = prep?.maxVariables ?? 8;
  const overCap = chosen.length > maxVariables;
  const active = run && (run.status === 'running' || run.status === 'paused');
  const setupBlocked = !!activeRun;

  const start = async () => {
    // One key per press intent: a double press reuses it and the server
    // returns the same run; a fresh key is minted after a successful start.
    if (!pressKey.current) pressKey.current = `press-${Math.random().toString(36).slice(2)}-${Date.now()}`;
    setBusy('start'); setError(''); setOpened('');
    const seedNum = seed.trim() === '' ? undefined : Number(seed);
    const r = await act<{ run: OvernightRun }>('overnight-start', {
      buildId, goal, cap: Number(cap),
      ...(seedNum != null && Number.isFinite(seedNum) ? { seed: Math.round(seedNum) } : {}),
      variables: chosen.map((x) => ({ id: x.v.id, min: x.min, max: x.max })),
      idempotencyKey: pressKey.current,
    });
    setBusy('');
    if (!r.ok || !r.result) { setError(r.message || 'The run could not start.'); return; }
    pressKey.current = `press-${Math.random().toString(36).slice(2)}-${Date.now()}`;
    setSetupOpen(false);
    setActiveRun(r.result.run);
    setRun(r.result.run);
    void loadHistory();
  };
  const control = async (name: string) => {
    if (!run) return;
    setBusy(name); setError('');
    const r = await act<{ run: OvernightRun }>(name, { runId: run.id });
    setBusy('');
    if (!r.ok || !r.result) { setError(r.message || 'That did not work.'); return; }
    setRun(r.result.run);
    setActiveRun((prev) => {
      if (prev?.id !== r.result!.run.id) return prev;
      return r.result!.run.status === 'running' || r.result!.run.status === 'paused' ? r.result!.run : null;
    });
    void loadHistory();
  };
  const openWinner = async (w: OvernightWinner) => {
    if (!run) return;
    setBusy(w.versionId); setError('');
    const r = await act<{ buildId: string; name: string; headline?: string }>('overnight-open-winner', { runId: run.id, versionId: w.versionId });
    setBusy('');
    if (!r.ok || !r.result) { setError(r.message || 'That winner could not be opened.'); return; }
    setOpened(`Saved as a new build: ${r.result.name}. The starting design was not changed.`);
    const g = await act<{ run: OvernightRun }>('overnight-get', { runId: run.id });
    if (g.ok && g.result) setRun(g.result.run);
    void loadHistory();
    onOpenBuild?.(r.result.buildId);
  };

  if (!prep && !error) return <p role="status" className="flex items-center gap-1.5 text-[14px]"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> Loading overnight runs…</p>;
  if (!prep) return <p role="alert" className="text-[14px] text-[color:var(--ws-amber)]">{error}</p>;

  const varLabel = new Map((run?.settings.variables ?? []).map((v) => [v.id, `${v.nodeName} ${v.label}`]));
  const btn = 'inline-flex min-h-[40px] items-center gap-1.5 rounded-md border border-[color:var(--ws-line-strong)] px-3 py-1.5 text-[14px] font-medium text-[color:var(--ws-text)] transition-colors hover:bg-[color:var(--ws-arc-soft)] disabled:opacity-50';
  const input = 'ws-num min-h-[40px] w-[5.5rem] rounded border border-[color:var(--ws-line-strong)] bg-transparent px-2 py-1 text-right text-[14px] disabled:opacity-40';

  return (
    <div data-testid="overnight-panel" className="space-y-3 text-[14px]">
      <p className="text-[14px] leading-relaxed">
        Pick sizes that may change and what matters. ConKay tries versions on the server while you are away —
        you can close this page. In the morning the best few sit beside the starting design, with the checks
        each one passed. The starting design is never changed.
      </p>
      {prep.intensity === 'off' ? (
        <p role="alert" className="text-[14px] text-[color:var(--ws-amber)]">
          Concord is set to do nothing by itself (CONCORD_AI_INTENSITY=off), so an overnight run cannot start until the owner changes that setting.
        </p>
      ) : null}
      {error ? <p role="alert" className="text-[14px] text-[color:var(--ws-amber)]">{error}</p> : null}
      {opened ? <p role="status" className="text-[14px] text-[color:var(--ws-go)]">{opened}</p> : null}

      {activeRun && activeRun.buildId !== buildId ? (
        <section aria-label="A run is already going" data-testid="overnight-active-elsewhere"
          className="rounded-lg border border-[color:var(--ws-amber)]/60 p-3">
          <p className="text-[14px] leading-relaxed">
            A run is already going on <strong>{activeRun.designName ?? 'another design'}</strong> ({activeRun.status},{' '}
            {activeRun.tried} of {activeRun.cap} tried · seed {activeRun.seed ?? '—'}). One run at a time, so a new
            run cannot start here until that one finishes or is cancelled.
          </p>
          {onOpenBuild ? (
            <button type="button" className={`${btn} mt-2`} onClick={() => onOpenBuild(activeRun.buildId)}
              data-testid="overnight-open-active-design">
              Open that design to see it
            </button>
          ) : null}
        </section>
      ) : activeRun && run?.id !== activeRun.id ? (
        <section aria-label="A run is already going" data-testid="overnight-active-here"
          className="rounded-lg border border-[color:var(--ws-amber)]/60 p-3">
          <p className="text-[14px] leading-relaxed">
            A run is {activeRun.status} on this design ({activeRun.tried} of {activeRun.cap} tried · seed{' '}
            {activeRun.seed ?? '—'}). You are looking at an earlier run; a new run cannot start until the active
            one finishes or is cancelled.
          </p>
          <button type="button" className={`${btn} mt-2`} onClick={() => setRun(activeRun)}
            data-testid="overnight-view-active">
            View the active run
          </button>
        </section>
      ) : null}

      {run ? (
        <section aria-label="Overnight run" data-testid="overnight-run" className="rounded-lg border border-[color:var(--ws-line)] p-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="text-[15px] font-medium text-[color:var(--ws-text)]">
              {run.status === 'done' ? 'Morning results' : run.status === 'cancelled' ? 'Run cancelled' : run.status === 'failed' ? 'Run stopped' : 'Improving overnight'}
              <span className="ml-2 font-normal text-[color:var(--ws-faint)]">{GOAL_LABEL[run.goal] ?? run.goal} · {run.designName} · seed {run.seed ?? '—'}</span>
            </p>
            <p className="ws-num text-[14px]" role="status">
              {run.tried} of {run.cap} tried · {run.passed} passed · {run.failed} failed
              {run.status === 'paused' ? ' · paused' : run.status === 'running' ? ' · running' : ''}
              {run.waiting === 'autonomy_off' ? ' · waiting: autonomy is off' : ''}
            </p>
          </div>
          <div className="mt-2 h-1 overflow-hidden rounded bg-[color:var(--ws-line)]" aria-hidden>
            <div className="h-full bg-[color:var(--ws-arc)] transition-[width]" style={{ width: `${run.cap ? Math.min(100, (run.tried / run.cap) * 100) : 0}%` }} />
          </div>
          {active ? (
            <div className="mt-2.5 flex flex-wrap gap-2">
              {run.status === 'running' ? (
                <button type="button" className={btn} disabled={!!busy} onClick={() => void control('overnight-pause')} data-testid="overnight-pause">
                  <Pause className="h-3.5 w-3.5" aria-hidden /> Pause
                </button>
              ) : (
                <button type="button" className={btn} disabled={!!busy} onClick={() => void control('overnight-resume')} data-testid="overnight-resume">
                  <Play className="h-3.5 w-3.5" aria-hidden /> Resume
                </button>
              )}
              <button type="button" className={btn} disabled={!!busy} onClick={() => void control('overnight-cancel')} data-testid="overnight-cancel">
                <X className="h-3.5 w-3.5" aria-hidden /> Cancel run
              </button>
              <span className="self-center text-[14px] text-[color:var(--ws-faint)]">One run at a time. It keeps going if you close this page.</span>
            </div>
          ) : null}

          {run.status === 'done' || run.status === 'cancelled' || run.status === 'failed' ? (
            <div className="mt-3 space-y-3">
              {run.message ? <p className="text-[14px] leading-relaxed text-[color:var(--ws-text)]" data-testid="overnight-message">{run.message}</p> : null}
              {/* Stacked: this panel lives in ConKay's narrow design rail, so
                  side-by-side cards crush the numbers. */}
              <div className="flex flex-col gap-2">
                <article className="rounded-md border border-[color:var(--ws-line)] p-2.5" data-testid="overnight-original">
                  {/* Distinct morning states, never contradictory: already-the-best
                      only when versions passed and none beat it; nothing-passed and
                      a failing starting design say their own thing. */}
                  <p className="text-[14px] font-semibold text-[color:var(--ws-text)]">Starting design{run.originalBest && run.passed > 0 ? ' — already the best' : run.status === 'done' && run.passed === 0 ? ' — no version passed' : run.original && !run.original.feasible ? ' — does not pass yet' : ''}</p>
                  {run.original ? (
                    <>
                    <dl className="ws-num mt-1 space-y-0.5 text-[14px]">
                      <div className="flex justify-between"><dt>mass</dt><dd>{kg(run.original.massKg)}</dd></div>
                      <div className="flex justify-between"><dt>material estimate</dt><dd>{usd(run.original.costUsd)}</dd></div>
                      <div className="flex justify-between"><dt>closest check</dt><dd>{pctUse(run.original.worstUtilization)}</dd></div>
                      <div className="flex justify-between"><dt>checks</dt><dd>{run.original.feasible ? `passed the ${run.original.checks.length} we ran` : 'does not pass'}</dd></div>
                    </dl>
                    {run.original.checks.length ? (
                      <ul className="mt-1.5 space-y-1" data-testid="overnight-original-checks">
                        {run.original.checks.map((c, ci) => (
                          <li key={`${c.check}-${ci}`} className="flex flex-wrap justify-between gap-x-3">
                            <span>{c.plain ?? c.check}{c.plain && c.plain !== c.check ? <span className="block text-[color:var(--ws-faint)]">{c.check}</span> : null}</span>
                            <span className="ws-num shrink-0">{pctUse(c.utilization)}</span>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    {run.original.failing?.length ? (
                      <p className="mt-1.5 leading-relaxed">
                        Starting design does not pass:{' '}
                        {run.original.failing.map((f, fi) => (
                          <span key={`${f.check}-${fi}`}>
                            {fi > 0 ? '; ' : ''}{f.plain ?? f.check} at {pctUse(f.utilization)}
                            {f.plain && f.plain !== f.check ? <span className="block text-[color:var(--ws-faint)]">{f.check}</span> : null}
                          </span>
                        ))}.
                      </p>
                    ) : null}
                    </>
                  ) : <p className="mt-1 text-[14px]">No starting numbers were recorded.</p>}
                </article>
                {(run.winners ?? []).map((w, i) => (
                  <article key={w.versionId} className="rounded-md border border-[color:var(--ws-arc)]/50 p-2.5" data-testid={`overnight-winner-${i}`}>
                    <p className="text-[14px] font-semibold text-[color:var(--ws-text)]">
                      Winner {i + 1} <span className="font-normal text-[color:var(--ws-faint)]">· version {w.idx + 1}{w.onParetoFront ? ' · no version tried beats it on everything' : ''}</span>
                    </p>
                    <dl className="ws-num mt-1 space-y-0.5 text-[14px]">
                      <div className="flex justify-between"><dt>mass</dt><dd>{kg(w.massKg)}</dd></div>
                      <div className="flex justify-between"><dt>material estimate</dt><dd>{usd(w.costUsd)}</dd></div>
                      <div className="flex justify-between"><dt>closest check</dt><dd>{pctUse(w.worstUtilization)}</dd></div>
                    </dl>
                    <ul className="mt-1.5 space-y-0.5 text-[14px]">
                      {w.edits.map((e) => (
                        <li key={e.id} className="flex justify-between gap-2"><span className="min-w-0 truncate">{varLabel.get(e.id) ?? e.id}</span><span className="ws-num shrink-0">{fmtSize(e.value)}</span></li>
                      ))}
                    </ul>
                    <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-[14px] leading-relaxed">
                      {w.why.map((t) => <li key={t}>{t}</li>)}
                    </ul>
                    {w.checks.length ? (
                      <div className="mt-2">
                        <p className="font-medium text-[color:var(--ws-text)]">Checks it passed</p>
                        <ul className="mt-1 space-y-1" data-testid={`overnight-winner-checks-${i}`}>
                          {w.checks.map((c, ci) => (
                            <li key={`${c.check}-${ci}`} className="flex flex-wrap justify-between gap-x-3">
                              <span>{c.plain ?? c.check}{c.plain && c.plain !== c.check ? <span className="block text-[color:var(--ws-faint)]">{c.check}</span> : null}</span>
                              <span className="ws-num shrink-0">{pctUse(c.utilization)}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                    {w.uncertainty?.probabilityAnyNotMet ? (
                      <p className="mt-1.5 text-[14px] text-[color:var(--ws-faint)]">
                        With material, load and size scatter ({w.uncertainty.samples} samples): a check is not met in{' '}
                        {w.uncertainty.probabilityAnyNotMet.zeroFailures
                          ? `under ${(w.uncertainty.probabilityAnyNotMet.high * 100).toPrecision(2)} % of samples (none failed)`
                          : `${(w.uncertainty.probabilityAnyNotMet.p * 100).toPrecision(3)} % of samples`}.
                      </p>
                    ) : w.uncertainty?.unavailable ? (
                      <p className="mt-1.5 text-[14px] text-[color:var(--ws-faint)]">Scatter check unavailable: {w.uncertainty.unavailable}</p>
                    ) : null}
                    {w.uncertainty?.warnings?.length ? (
                      <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[14px] text-[color:var(--ws-faint)]" data-testid={`overnight-uncertainty-warnings-${i}`}>
                        {w.uncertainty.warnings.map((warning) => <li key={warning}>Scatter check note: {warning}</li>)}
                      </ul>
                    ) : null}
                    {w.uncertainty?.method ? (
                      <p className="mt-1 text-[14px] text-[color:var(--ws-faint)]">Scatter method: {w.uncertainty.method}</p>
                    ) : null}
                    <button type="button" className={cn(btn, 'mt-2.5 w-full justify-center border-[color:var(--ws-arc)] text-[color:var(--ws-arc)]')}
                      disabled={!!busy} onClick={() => void openWinner(w)} data-testid={`overnight-open-${i}`}>
                      {busy === w.versionId ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : null}
                      {w.openedBuildId ? 'Open the saved winner' : 'Open as a new design'}
                    </button>
                  </article>
                ))}
              </div>
              {run.failureReasons.length ? (
                <div>
                  <p className="text-[14px] font-medium text-[color:var(--ws-text)]">
                    Why versions failed{run.failureReasons.length > 6 && !showAllReasons ? ` — showing 6 of ${run.failureReasons.length} reasons` : ''}
                  </p>
                  <ul className="mt-1 space-y-0.5 text-[14px]">
                    {(showAllReasons ? run.failureReasons : run.failureReasons.slice(0, 6)).map((r) => (
                      <li key={`${r.reason}-${r.rawReason ?? ''}`} className="flex justify-between gap-3">
                        <span className="min-w-0">
                          {r.reason}
                          {r.rawReason && r.rawReason !== r.reason ? <span className="block text-[color:var(--ws-faint)]">{r.rawReason}</span> : null}
                          {r.closestUtilization != null ? (
                            <span className="block text-[color:var(--ws-faint)]">closest a version came: {pctUse(r.closestUtilization)}</span>
                          ) : null}
                        </span>
                        <span className="ws-num shrink-0">{r.count}×</span>
                      </li>
                    ))}
                  </ul>
                  {run.failureReasons.length > 6 ? (
                    <button type="button" className={cn(btn, 'mt-1.5')} data-testid="overnight-reasons-toggle"
                      onClick={() => setShowAllReasons((v) => !v)}>
                      {showAllReasons ? 'Show fewer reasons' : `Show all ${run.failureReasons.length} reasons`}
                    </button>
                  ) : null}
                </div>
              ) : null}
              <p className="text-[14px] text-[color:var(--ws-faint)]">
                Passed means passed the checks we ran on the starting design&rsquo;s loads, safety factors and limits — not a guarantee about the real thing.
                Material estimates are indicative library prices by weight, not quotes, and nothing here is for sale.
              </p>
            </div>
          ) : null}
        </section>
      ) : null}

      {!setupOpen && !active ? (
        <button type="button" className={btn} disabled={setupBlocked}
          title={setupBlocked ? 'One overnight run at a time — the active run must finish or be cancelled first' : undefined}
          onClick={() => setSetupOpen(true)} data-testid="overnight-setup">
          <MoonStar className="h-4 w-4" aria-hidden /> {run ? 'Improve again overnight' : 'Set up an overnight run'}
        </button>
      ) : null}
      {setupBlocked && !active && !setupOpen ? (
        <p className="text-[14px] text-[color:var(--ws-faint)]" data-testid="overnight-setup-blocked">
          Setup is unavailable while a run is active — one run at a time.
        </p>
      ) : null}
      {!active && setupOpen ? (
        <section aria-label="Start an overnight run" data-testid="overnight-start-sheet" className="space-y-3">
          {prep.variables.length === 0 ? (
            <p className="text-[14px]">This design has no cross-section sizes that may change, so there is nothing to search. Ask Kay to plan it with sized parts first.</p>
          ) : (
            <>
              <fieldset>
                <legend className="text-[14px] font-medium text-[color:var(--ws-text)]">
                  What may change <span className="font-normal text-[color:var(--ws-faint)]" data-testid="overnight-var-count">
                    · {chosen.length} of {maxVariables} sizes chosen
                  </span>
                </legend>
                {rows.length > 12 ? (
                  <input value={varFilter} onChange={(e) => setVarFilter(e.target.value)}
                    placeholder="Filter sizes by part or name" aria-label="Filter sizes"
                    className="mt-1.5 min-h-[40px] w-full rounded border border-[color:var(--ws-line-strong)] bg-transparent px-2 py-1 text-[14px]" />
                ) : null}
                {chosen.length >= maxVariables ? (
                  <p className="mt-1 text-[14px] text-[color:var(--ws-faint)]">
                    At most {maxVariables} sizes may change in one run — untick one to choose another.
                  </p>
                ) : null}
                <ul className="mt-1.5 space-y-1.5">
                  {rows.map((r, i) => {
                    const groupHead = i === 0 || rows[i - 1].v.nodeName !== r.v.nodeName;
                    const hidden = varFilter.trim() !== ''
                      && !`${r.v.nodeName} ${r.v.label}`.toLowerCase().includes(varFilter.trim().toLowerCase());
                    if (hidden && !r.on) return null;
                    const capBlocked = !r.on && chosen.length >= maxVariables;
                    return (
                    <li key={r.v.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      {groupHead ? (
                        <p className="basis-full pt-1 text-[14px] font-medium text-[color:var(--ws-faint)]">{r.v.nodeName}</p>
                      ) : null}
                      {/* Label on its own line, full 40px tap row: the panel
                          lives in a narrow rail/drawer. */}
                      <label className="flex min-h-[40px] min-w-0 basis-full items-center gap-2 text-[14px]">
                        <input type="checkbox" checked={r.on} disabled={capBlocked} className="h-5 w-5 shrink-0"
                          aria-label={`${r.v.nodeName} ${r.v.label} may change`}
                          onChange={(e) => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, on: e.target.checked } : x)))} />
                        <span className="min-w-0 truncate" title={`${r.v.nodeName} ${r.v.label} = ${r.v.value}`}>
                          {r.v.nodeName} {r.v.label} <span className="ws-num text-[color:var(--ws-faint)]">now {r.v.value}</span>
                        </span>
                      </label>
                      <span className="ml-7 flex items-center gap-2">
                        <input value={r.min} disabled={!r.on} aria-label={`${r.v.nodeName} ${r.v.label} lowest`} className={input}
                          onChange={(e) => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, min: e.target.value } : x)))} />
                        <span aria-hidden>–</span>
                        <input value={r.max} disabled={!r.on} aria-label={`${r.v.nodeName} ${r.v.label} highest`} className={input}
                          onChange={(e) => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, max: e.target.value } : x)))} />
                      </span>
                    </li>
                    );
                  })}
                </ul>
              </fieldset>
              <fieldset>
                <legend className="text-[14px] font-medium text-[color:var(--ws-text)]">What matters</legend>
                <div className="mt-1.5 flex flex-wrap gap-2" role="radiogroup" aria-label="Goal">
                  {prep.goals.map((g) => (
                    <button key={g.id} type="button" role="radio" aria-checked={goal === g.id} disabled={!g.available}
                      title={g.why} onClick={() => setGoal(g.id)} data-testid={`overnight-goal-${g.id}`}
                      className={cn(btn, goal === g.id && 'border-[color:var(--ws-arc)] bg-[color:var(--ws-arc-soft)] text-[color:var(--ws-arc)]')}>
                      {GOAL_LABEL[g.id] ?? g.id}
                    </button>
                  ))}
                </div>
                {prep.goals.filter((g) => !g.available).map((g) => (
                  <p key={g.id} className="mt-1 text-[14px] text-[color:var(--ws-faint)]">{GOAL_LABEL[g.id]} is not offered: {g.why}.</p>
                ))}
              </fieldset>
              <div className="flex flex-wrap items-end gap-3">
                <label className="text-[14px]">
                  <span className="mb-1 block font-medium text-[color:var(--ws-text)]">Versions to try</span>
                  <input value={cap} inputMode="numeric" aria-label="Versions to try" className={cn(input, 'w-20 text-left')}
                    onChange={(e) => setCap(e.target.value.replace(/[^0-9]/g, ''))} />
                </label>
                <label className="text-[14px]">
                  <span className="mb-1 block font-medium text-[color:var(--ws-text)]">Seed (optional)</span>
                  <input value={seed} inputMode="numeric" aria-label="Seed (optional)" placeholder="fresh seed"
                    className={cn(input, 'w-36 min-w-0 text-left')}
                    onChange={(e) => setSeed(e.target.value.replace(/[^0-9-]/g, ''))} />
                </label>
                <button type="button" disabled={!!busy || !chosen.length || overCap || setupBlocked || prep.intensity === 'off'} onClick={() => void start()}
                  data-testid="overnight-start"
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-md bg-[color:var(--ws-arc)] px-4 py-2 text-[15px] font-semibold text-[color:var(--ws-void)] transition-[filter] hover:brightness-110 disabled:opacity-50">
                  {busy === 'start' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <MoonStar className="h-4 w-4" aria-hidden />}
                  Improve overnight
                </button>
                <span className="pb-1 text-[14px] text-[color:var(--ws-faint)]">
                  300 is a night&rsquo;s worth; 20 is a quick try. Each run gets a fresh seed, shown with its results,
                  so improving again explores new versions. Set a seed to repeat a run exactly: same ranges and seed
                  try the same versions.
                </span>
              </div>
              {prep.willNotChange.length ? (
                <details open className="text-[14px]">
                  <summary className="flex min-h-[40px] cursor-pointer items-center font-medium text-[color:var(--ws-text)]">Will not change ({prep.willNotChange.length})</summary>
                  <ul className="mt-1.5 space-y-0.5">
                    {prep.willNotChange.map((w) => (
                      <li key={w.id} className="flex justify-between gap-3">
                        <span className="min-w-0 truncate">{w.label} <span className="text-[color:var(--ws-faint)]">· {w.kind}</span></span>
                        <span className="ws-num shrink-0">{w.value}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-1 text-[14px] text-[color:var(--ws-faint)]">A version that carried less load, lowered a safety factor, loosened a limit or dropped a check is refused, never counted as passing.</p>
                </details>
              ) : null}
            </>
          )}
        </section>
      ) : null}

      {history.length > 1 || (history.length === 1 && run && history[0].id !== run.id) ? (
        <section aria-label="Earlier overnight runs">
          <p className="text-[14px] font-medium text-[color:var(--ws-text)]">Earlier runs on this design</p>
          <ul className="mt-1.5 space-y-1">
            {history.map((h) => (
              <li key={h.id}>
                <button type="button" onClick={() => setRun(h)} aria-pressed={run?.id === h.id}
                  className={cn('flex min-h-[40px] w-full items-center justify-between gap-3 rounded-md border px-2.5 py-1.5 text-left text-[14px]',
                    run?.id === h.id ? 'border-[color:var(--ws-arc)]' : 'border-[color:var(--ws-line)] hover:border-[color:var(--ws-arc)]')}>
                  <span>{new Date(h.createdAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} · {GOAL_LABEL[h.goal] ?? h.goal} · seed {h.seed ?? '—'}</span>
                  <span className="ws-num shrink-0">{h.status} · {h.tried}/{h.cap} tried · {h.passed} passed</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
