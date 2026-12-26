'use client';

/**
 * BuildReportCard — what a ConKay build proved, and where you change it.
 * Every row is a solver run: "Checked" compares a demand with a capacity
 * (pass / fail, with the basis); "Not checked" says why. Pick a part (in the
 * model or the list) to see its own checks and edit its sizes and material in
 * any unit; loads and the safety factor are edited the same way. An edit
 * re-runs every solver on the server; nothing changes here until it returns.
 */

import { useState } from 'react';
import { AlertTriangle, BookOpen, Check, ChevronDown, ChevronRight, CircleHelp, Loader2, Sparkles, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { BuildCheck, BuildParameter, BuildPart, BuildReport, BuildSizing, BuildUncertainty, PartStatus, UncertaintyProbability, UncertaintyRun } from '@/lib/conkay/build-report';
import { parseNumberText } from '@/lib/conkay/field-units';
import type { ChatArtifact } from '@/components/chat/ChatArtifacts';
import { BuiltIt, MakeIt } from './BuildMakePanel';
import { OvernightPanel } from './OvernightPanel';
import { FamilyTreePanel } from './FamilyTreePanel';
import { WorldPhysicsPanel } from './WorldPhysicsPanel';
import { useClientConfig } from '@/hooks/useClientConfig';
import { byUse, checkName, partNames, plainCheck, tightest } from '@/lib/conkay/plain-check';
import { passGateForReport, type ReportGate } from '@/lib/conkay/proving-ground';

export type BuildEdit = { id: string; value: string };
export type EditResult = { ok: boolean; errors?: string[] };

// 'mismatch': the built part does not match the stated spec (server gate).
type PartStatusEx = PartStatus | 'mismatch';
const STATUS_TEXT: Record<PartStatusEx, string> = { pass: 'passes its checks', warn: 'passes, with warnings', fail: 'fails a check', unchecked: 'nothing checked it yet', mismatch: 'does not match the spec' };
const STATUS_CLASS: Record<PartStatusEx, string> = {
  pass: 'text-[color:var(--ws-go)]', warn: 'text-[color:var(--ws-amber)]', fail: 'text-[color:var(--ws-bad,#f87171)]', unchecked: 'text-[color:var(--ws-faint)]', mismatch: 'text-[color:var(--ws-amber)]',
};

function PartRow({ p, depth, mass, status, selected, onSelect }: { p: BuildPart; depth: number; mass: Map<string, string | null>; status?: Record<string, PartStatusEx>; selected?: string | null; onSelect?: (id: string | null) => void }) {
  const st = status?.[p.id];
  const label = (
    <span className="block min-w-0 truncate capitalize">
      {st ? <span aria-hidden className={cn('mr-1', STATUS_CLASS[st])}>●</span> : null}
      {p.name}{p.material ? <span className="text-[color:var(--ws-faint)]"> · {p.material}</span> : null}
    </span>
  );
  return (
    <>
      <li className="flex min-w-0 justify-between gap-2 py-0.5" style={{ paddingLeft: depth * 10 }}>
        {onSelect && p.shape ? (
          <button type="button" onClick={() => onSelect(selected === p.id ? null : p.id)} aria-pressed={selected === p.id} data-testid={`build-part-${p.id}`}
            className={cn('min-w-0 flex-1 text-left hover:text-[color:var(--ws-arc)]', selected === p.id && 'font-semibold text-[color:var(--ws-arc)]')}>{label}</button>
        ) : <span className="min-w-0 flex-1">{label}</span>}
        {mass.get(p.id) ? <span className="ws-num shrink-0 text-[color:var(--ws-faint)]">{mass.get(p.id)}</span> : null}
      </li>
      {p.children.map((k) => <PartRow key={k.id} p={k} depth={depth + 1} mass={mass} status={status} selected={selected} onSelect={onSelect} />)}
    </>
  );
}

const countParts = (ps: BuildPart[]): number => ps.reduce((n, p) => n + (p.children.length ? countParts(p.children) : 1), 0);

function Section({ title, count, open: start, children, testId }: { title: string; count?: number; open: boolean; children: React.ReactNode; testId: string }) {
  const [open, setOpen] = useState(start);
  return (
    <div className="border-t border-[color:var(--ws-line)]" data-testid={testId}>
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open}
        className="flex w-full items-center justify-between px-3 py-1.5 text-[11px] font-medium text-[color:var(--ws-text)] hover:bg-[color:var(--ws-arc-soft)]">
        <span>{title} <span className="ws-num text-[color:var(--ws-faint)]">{count}</span></span>
        {open ? <ChevronDown className="h-3.5 w-3.5" aria-hidden /> : <ChevronRight className="h-3.5 w-3.5" aria-hidden />}
      </button>
      {open && <div className="px-3 pb-2">{children}</div>}
    </div>
  );
}

/** `technical`: also what the solver itself calls the check, for whoever verifies it. */
function CheckList({ checks, names, technical = false }: { checks: BuildCheck[]; names: Map<string, string>; technical?: boolean }) {
  if (!checks.length) return <p>No check had a limit to compare against yet.</p>;
  return (
    <ul className="space-y-1">
      {checks.map((c, i) => {
        const p = plainCheck(c, names);
        return (
        <li key={`${c.solver}-${c.check}-${i}`} className="flex gap-1.5" title={p.known ? `${c.targetName}: ${c.check}` : undefined}>
          {c.pass ? <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[color:var(--ws-go)]" aria-label="passes" /> : <X className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[color:var(--ws-bad,#f87171)]" aria-label="fails" />}
          <span className="min-w-0">
            <span className="text-[color:var(--ws-text)]">{p.title}</span>
            <span className="ws-num block text-[color:var(--ws-muted)]">{p.numbers}</span>
            {p.detail ? <span className="block text-[10.5px] text-[color:var(--ws-faint)]">{p.detail}</span> : null}
            {technical && p.known ? <span className="block text-[10.5px] text-[color:var(--ws-faint)]">solver: {c.check}</span> : null}
            {c.basis ? <span className="block text-[10.5px] text-[color:var(--ws-faint)]">limit: {c.basis}</span> : null}
          </span>
        </li>
        );
      })}
    </ul>
  );
}

const HINT: Record<string, string> = { length: 'e.g. 3/4 in, 2 ft 3 in, 19 mm', force: 'e.g. 200 N, 45 lbf', force_per_length: 'e.g. 25 lbf/ft, 350 N/m', ratio: 'a number' };

function ParamRow({ p, busy, onEdit }: { p: BuildParameter; busy: boolean; onEdit: (e: BuildEdit[]) => Promise<EditResult> }) {
  const [text, setText] = useState(p.value);
  const [seen, setSeen] = useState(p.value);
  const [error, setError] = useState('');
  if (seen !== p.value) { setSeen(p.value); setText(p.value); }
  const commit = async (value: string) => {
    if (value.trim() === p.value || !value.trim()) { setText(p.value); return; }
    if ((p.dim === 'length' || p.dim === 'force' || p.dim === 'force_per_length') && parseNumberText(value.trim()) != null) {
      setError(`“${value.trim()}” what — ${p.dim === 'length' ? 'mm, m, or in' : 'N, kN, or lbf'}? A bare number is not applied.`);
      setText(p.value);
      return;
    }
    setError('');
    const r = await onEdit([{ id: p.id, value: value.trim() }]);
    if (!r.ok) { setError((r.errors || ['not changed']).join('; ')); setText(p.value); }
  };
  const id = `param-${p.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
  return (
    <li className="py-0.5">
      <label htmlFor={id} className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate" title={p.label}>{p.label}</span>
        {p.dim === 'material' && p.options ? (
          <select id={id} value={text} disabled={busy} data-testid={id}
            onChange={(e) => { setText(e.target.value); void commit(e.target.value); }}
            className="max-w-[9rem] rounded border border-[color:var(--ws-line-strong)] bg-transparent px-1 py-0.5 text-[11px] text-[color:var(--ws-text)]">
            {p.options.map((o) => <option key={o} value={o} className="bg-black">{o}</option>)}
          </select>
        ) : (
          <input id={id} value={text} disabled={busy} data-testid={id} title={HINT[p.dim] || ''} placeholder={HINT[p.dim] || ''}
            aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-err` : undefined}
            onChange={(e) => { setText(e.target.value); if (error) setError(''); }}
            onBlur={() => void commit(text)}
            onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { setText(p.value); (e.target as HTMLInputElement).blur(); } }}
            className="ws-num w-28 rounded border border-[color:var(--ws-line-strong)] bg-transparent px-1.5 py-0.5 text-right text-[11px] text-[color:var(--ws-text)] focus:border-[color:var(--ws-arc)] focus:outline-none" />
        )}
      </label>
      {error ? <p id={`${id}-err`} role="alert" className="mt-0.5 text-right text-[10.5px] text-[color:var(--ws-amber)]">{error}</p> : null}
    </li>
  );
}

export type SizeVariable = { id: string; min?: string; max?: string; stock?: string[] };
export type SizeResult = { ok: boolean; errors?: string[]; sizing?: BuildSizing };

/** Cross-section sizes are sized by default; layout lengths (spans, heights of things) stay as drawn. */
const SECTION_LABEL = /^(?:thickness|wall|diameter|outside diameter|flange thickness|web thickness|flange width|height|skin thickness)$/;

/** "3/4 in" → bounds ¼× … 4× in the same unit. */
function defaultBounds(value: string): { min: string; max: string } {
  const m = /^(.*?\d[\d./\s-]*?)\s*([a-zA-Z"″'′µ]+)$/.exec(value.trim());
  const n = m ? parseNumberText(m[1]) : null;
  if (!m || n == null || !(n > 0)) return { min: '', max: '' };
  const fmt = (x: number) => String(Number(x.toPrecision(3)));
  return { min: `${fmt(n / 4)} ${m[2]}`, max: `${fmt(n * 4)} ${m[2]}` };
}

function SizeResultView({ sizing, names }: { sizing: BuildSizing; names: Map<string, string> }) {
  const kg = (x?: number) => (Number.isFinite(x) ? `${Number((x as number).toPrecision(3))} kg` : '—');
  return (
    <div className="mt-1.5 space-y-0.5 text-[11px]" data-testid="build-size-result">
      {(sizing.changes || []).map((c) => (
        <p key={c.id}><span className="text-[color:var(--ws-text)]">{c.label}</span>: <span className="ws-num">{c.from} → {c.to}</span>{c.atBound ? <span className="text-[color:var(--ws-faint)]"> (at its {c.atBound})</span> : null}</p>
      ))}
      <p className="ws-num">mass {kg(sizing.before.mass)} → {kg(sizing.after?.mass)}</p>
      {sizing.binding?.length ? <p className="text-[10.5px] text-[color:var(--ws-faint)]">set by: {[...new Set(sizing.binding.map((b) => checkName(b, names)))].join('; ')}</p> : null}
      <p className="text-[10.5px] text-[color:var(--ws-faint)]">{sizing.evaluations} solver runs</p>
    </div>
  );
}

function SizePanel({ params, names, busy, onSize }: { params: BuildParameter[]; names: Map<string, string>; busy: boolean; onSize: (v: SizeVariable[]) => Promise<SizeResult> }) {
  const [rows, setRows] = useState(() => params.map((p) => ({ p, on: SECTION_LABEL.test(p.label), ...defaultBounds(p.value) })));
  const [result, setResult] = useState<SizeResult | null>(null);
  const chosen = rows.filter((r) => r.on);
  const run = async () => {
    setResult(null);
    setResult(await onSize(chosen.map((r) => ({ id: r.p.id, min: r.min, max: r.max }))));
  };
  return (
    <div data-testid="build-size">
      <p className="mb-1.5 text-[10.5px] text-[color:var(--ws-faint)]">Tick what may change and its range (any unit). ConKay&rsquo;s solvers find the lightest sizes where every check passes; nothing is guessed.</p>
      <ul className="space-y-1">
        {rows.map((r, i) => (
          <li key={r.p.id} className="flex items-center gap-1.5">
            <input type="checkbox" checked={r.on} aria-label={`size ${r.p.nodeName} ${r.p.label}`}
              onChange={(e) => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, on: e.target.checked } : x)))} />
            <span className="min-w-0 flex-1 truncate" title={`${r.p.nodeName} ${r.p.label} = ${r.p.value}`}>{r.p.nodeName} {r.p.label}</span>
            <input value={r.min} disabled={!r.on} aria-label={`${r.p.nodeName} ${r.p.label} min`} onChange={(e) => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, min: e.target.value } : x)))}
              className="ws-num w-16 rounded border border-[color:var(--ws-line-strong)] bg-transparent px-1 py-0.5 text-right text-[10.5px] disabled:opacity-40" />
            <span aria-hidden>–</span>
            <input value={r.max} disabled={!r.on} aria-label={`${r.p.nodeName} ${r.p.label} max`} onChange={(e) => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, max: e.target.value } : x)))}
              className="ws-num w-16 rounded border border-[color:var(--ws-line-strong)] bg-transparent px-1 py-0.5 text-right text-[10.5px] disabled:opacity-40" />
          </li>
        ))}
      </ul>
      <button type="button" onClick={() => void run()} disabled={busy || !chosen.length} data-testid="build-size-run"
        className="mt-2 flex items-center gap-1.5 rounded-md border border-[color:var(--ws-arc)] px-2.5 py-1 text-[11px] font-medium text-[color:var(--ws-arc)] hover:bg-[color:var(--ws-arc-soft)] disabled:opacity-40">
        <Sparkles className="h-3.5 w-3.5" aria-hidden /> Size it: lightest that passes
      </button>
      {result && !result.ok ? <p role="alert" className="mt-1.5 text-[10.5px] text-[color:var(--ws-amber)]">{(result.errors || []).join('; ')}</p> : null}
      {result?.ok && result.sizing && !result.sizing.feasible ? (
        <div className="mt-1.5 text-[11px]" data-testid="build-size-infeasible">
          <p className="text-[color:var(--ws-amber)]">{result.sizing.message}</p>
          <ul className="mt-1">{(result.sizing.failingAtLimits || []).map((f, i) => <li key={i}>· {checkName(f, names)} ({Math.round(f.utilization * 100)} %)</li>)}</ul>
        </div>
      ) : null}
      {result?.ok && result.sizing?.feasible ? <SizeResultView sizing={result.sizing} names={names} /> : null}
    </div>
  );
}

export type UncertaintyOptions = { samples?: number; loadCoV?: number; dimensionCoV?: number };
export type UncertaintyResult = { ok: boolean; errors?: string[]; uncertainty?: BuildUncertainty };

const num = (x: number) => { const v = x * 100; return String(Number(v.toPrecision(v >= 1 ? 3 : 2))); };
const pct = (x: number) => `${num(x)} %`;
/** "9.8 % (8.6–11.2 %)", or "under 0.3 %" when no sample failed (the bound N samples can show). */
export function formatProbability(pr: UncertaintyProbability, samples: number): string {
  if (pr.zeroFailures || pr.p === 0) return `under ${pct(pr.high)} (none of ${samples} failed)`;
  return `${pct(pr.p)} (${num(pr.low)}–${pct(pr.high)})`;
}

function UncertaintyRunView({ run, names, title, testId }: { run: UncertaintyRun; names: Map<string, string>; title: string; testId: string }) {
  return (
    <div className="mt-2" data-testid={testId}>
      <p className="text-[11px] font-medium text-[color:var(--ws-text)]">{title}</p>
      <p className="ws-num text-[11px]">any check not met: {formatProbability(run.probabilityAnyNotMet, run.samples)}</p>
      <ul className="mt-1 space-y-1">
        {run.checks.slice(0, 8).map((c, i) => (
          <li key={`${c.target}-${i}`} className="text-[11px]">
            <span className="block text-[color:var(--ws-text)]" title={c.check}>{checkName(c, names)}</span>
            <span className="ws-num block">use {Math.round(c.nominalUtilization * 100)} % · 90 % of samples {Math.round(c.utilization.p05 * 100)}–{Math.round(c.utilization.p95 * 100)} % · not met {formatProbability(c.probabilityNotMet, run.samples)}</span>
            {c.driver ? <span className="block text-[10.5px] text-[color:var(--ws-faint)]">moved most by {c.driver.input} (r = {c.driver.correlation})</span> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

function UncertaintyPanel({ names, busy, onRun }: { names: Map<string, string>; busy: boolean; onRun: (o: UncertaintyOptions) => Promise<UncertaintyResult> }) {
  const [samples, setSamples] = useState('1000');
  const [load, setLoad] = useState('10');
  const [size, setSize] = useState('1');
  const [result, setResult] = useState<UncertaintyResult | null>(null);
  const run = async () => {
    setResult(null);
    setResult(await onRun({ samples: Number(samples), loadCoV: Number(load) / 100, dimensionCoV: Number(size) / 100 }));
  };
  const u = result?.ok ? result.uncertainty : null;
  const field = (label: string, value: string, set: (v: string) => void, suffix: string) => (
    <label className="flex items-center justify-between gap-2 text-[11px]">
      <span>{label}</span>
      <span className="flex items-center gap-1">
        <input value={value} aria-label={label} inputMode="decimal" onChange={(e) => set(e.target.value)}
          className="ws-num w-16 rounded border border-[color:var(--ws-line-strong)] bg-transparent px-1 py-0.5 text-right text-[10.5px]" />
        <span className="w-6 text-[color:var(--ws-faint)]">{suffix}</span>
      </span>
    </label>
  );
  return (
    <div data-testid="build-uncertainty">
      <p className="mb-1.5 text-[10.5px] text-[color:var(--ws-faint)]">Real parts are not the drawing: strength varies by batch, loads are not exact, sizes are cut to a tolerance. Every solver re-runs on each sample; material scatter comes from cited sources, and what isn&rsquo;t known is said, not guessed.</p>
      <div className="space-y-1">
        {field('samples', samples, setSamples, '')}
        {field('load scatter (CoV)', load, setLoad, '%')}
        {field('size tolerance (CoV)', size, setSize, '%')}
      </div>
      <button type="button" onClick={() => void run()} disabled={busy} data-testid="build-uncertainty-run"
        className="mt-2 flex items-center gap-1.5 rounded-md border border-[color:var(--ws-arc)] px-2.5 py-1 text-[11px] font-medium text-[color:var(--ws-arc)] hover:bg-[color:var(--ws-arc-soft)] disabled:opacity-40">
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Sparkles className="h-3.5 w-3.5" aria-hidden />} How sure is it?
      </button>
      {result && !result.ok ? <p role="alert" className="mt-1.5 text-[10.5px] text-[color:var(--ws-amber)]">{(result.errors || []).join('; ')}</p> : null}
      {u ? (
        <>
          <UncertaintyRunView names={names} run={u.asWritten} title="Checks as written (with their safety factors)" testId="build-uncertainty-as-written" />
          {u.withoutSafetyFactors ? <UncertaintyRunView names={names} run={u.withoutSafetyFactors} title="Does it really break? (safety factors set to 1)" testId="build-uncertainty-real" /> : null}
          {u.asWritten.warnings.length ? <ul className="mt-1.5 text-[10.5px] text-[color:var(--ws-amber)]">{u.asWritten.warnings.map((w, i) => <li key={i}>· {w}</li>)}</ul> : null}
          <details className="mt-1.5 text-[10.5px] text-[color:var(--ws-faint)]">
            <summary className="cursor-pointer">What was varied, and from where</summary>
            <ul className="mt-1 space-y-0.5">{u.asWritten.inputs.map((i) => <li key={i.input}>· {i.input}: CoV {Math.round(i.cov * 1000) / 10} % — {i.source}</li>)}</ul>
            <p className="mt-1">{u.asWritten.method}. {u.asWritten.assumption}.</p>
          </details>
        </>
      ) : null}
    </div>
  );
}

/** Which of the report a place shows: the design and its sizes, what was tested, or how to make it. */
export type ReportPart = 'all' | 'design' | 'test' | 'make';

export function BuildReportCard({ part = 'all', headlineShown = false, onSeeAll, report, title, onClose, className, selected = null, onSelect, onEdit, onSize, onUncertainty, lastSizing, busy = false, stepHref, buildId, onCorrected, onOpenBuild }: {
  part?: ReportPart;
  /** The headline is already on screen (the phone drawer's handle). */
  headlineShown?: boolean;
  /** Opens the full list of checks (the design shows only the ones that matter). */
  onSeeAll?: () => void;
  /** The saved build: with it, how to make it and what the real one measured. */
  buildId?: string; onCorrected?: (artifact: ChatArtifact) => void;
  /** Opens another saved build on the table (an overnight winner). */
  onOpenBuild?: (id: string) => void;
  /** How sure every check is (Monte Carlo on the server; read-only). */
  onUncertainty?: (o: UncertaintyOptions) => Promise<UncertaintyResult>;
  onSize?: (variables: SizeVariable[]) => Promise<SizeResult>;
  /** The last sizing the solvers did on this build (it rides on the build, so it survives the refresh). */
  lastSizing?: BuildSizing | null;
  report: BuildReport; title?: string; onClose?: () => void; className?: string;
  /** The build as real B-rep solids (STEP), made by the CAD kernel on the server. */
  stepHref?: string;
  selected?: string | null; onSelect?: (id: string | null) => void;
  onEdit?: (edits: BuildEdit[]) => Promise<EditResult>; busy?: boolean;
}) {
  const clientCfg = useClientConfig();
  const shows = (...p: ReportPart[]) => part === 'all' || p.includes(part);
  const names = partNames(report.parts);
  const mass = new Map(report.masses.map((m) => [m.id, m.mass]));
  const tone = report.verdict === 'fails' ? 'text-[color:var(--ws-bad,#f87171)]' : report.verdict === 'passes_checked' ? 'text-[color:var(--ws-go)]' : 'text-[color:var(--ws-amber)]'; // 'mismatch' headline: amber, like its stamp
  const params = report.parameters || [];
  const revision = `${report.headline}|${params.map((p) => `${p.id}=${p.value}`).join('|')}`;
  const partIds = new Set(Object.keys(report.partStatus || {}));
  const findPart = (ps: BuildPart[]): BuildPart | null => { for (const p of ps) { if (p.id === selected) return p; const k = findPart(p.children); if (k) return k; } return null; };
  const sel = selected ? findPart(report.parts) : null;
  const selStatus = selected ? (report.partStatus as Record<string, PartStatusEx> | undefined)?.[selected] : undefined;
  // conditions (loads, flight, a drink, carried masses) live under Loads and settings, whatever node
  // holds them; a part's own panel keeps its sizes and material
  const isCondition = (p: BuildParameter) => !partIds.has(p.node) || p.id.split(':')[1]?.startsWith('props.');
  const settings = params.filter(isCondition);
  // The design leads with what matters: everything that fails, or the few checks nearest their limit.
  const failing = report.checked.filter((c) => !c.pass);
  const brief = part === 'design' && report.checked.length > 4
    ? tightest(failing.length ? failing : report.checked, names, failing.length ? failing.length : 3) : null;
  const selChecks = selected ? report.checked.filter((c) => c.part === selected || c.target === selected) : [];
  const selGaps = selected ? report.gaps.filter((g) => g.target === selected) : [];
  const stamp = (() => {
            const gate = passGateForReport({ ...report, gate: (report as { gate?: ReportGate | null }).gate });
            const cls = gate.verdict === 'PASS' ? 'text-[color:var(--ws-go)]' : gate.verdict === 'FAIL' ? 'text-[color:var(--ws-red)]' : 'text-[color:var(--ws-amber)]';
            return (
              <p className="mt-1.5" data-testid="pg-stamp">
                <span className={cn('pg-stamp text-[12px]', part !== 'all' && (headlineShown ? 'text-[13px]' : 'mb-1.5 text-[17px]'), cls)}>{busy ? 'RUNNING' : gate.stamp}</span>
                {gate.reasons.length ? <span className="ml-2 text-[10.5px] text-[color:var(--ws-amber)]">{gate.reasons.join('; ')}</span> : null}
              </p>
            );
  })();
  return (
    <div className={cn('ws-glass flex flex-col overflow-hidden rounded-lg text-[11.5px] text-[color:var(--ws-muted)]', part !== 'all' && !headlineShown && 'build-report-roomy', className)} data-testid="build-report">
      <div className="flex items-start justify-between gap-2 px-3 py-2">
        <div className="min-w-0">
          {part === 'all' ? <p className="truncate text-xs font-medium capitalize text-[color:var(--ws-text)]">{title || 'Build'}</p> : stamp}
          <p className={cn('mt-0.5 text-[11.5px] font-medium', tone, headlineShown && 'sr-only')} data-testid="build-headline">
            {busy ? <><Loader2 className="mr-1 inline h-3 w-3 animate-spin" aria-hidden />Re-checking…</> : report.headline}
          </p>
          {part === 'all' ? stamp : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {stepHref ? (
            <a href={stepHref} download data-testid="build-step" title="Real solids (B-rep) for CAD and CAM, made by the CAD kernel from this exact design"
              className="rounded px-1.5 py-0.5 text-[11px] text-[color:var(--ws-arc)] hover:bg-[color:var(--ws-arc-soft)]">STEP</a>
          ) : null}
          {onClose && <button type="button" onClick={onClose} className="rounded px-1.5 py-0.5 text-[11px] text-[color:var(--ws-arc)] hover:bg-[color:var(--ws-arc-soft)]">Close</button>}
        </div>
      </div>
      <div className="min-h-0 overflow-y-auto">
        {!shows('design', 'test') ? null : sel ? (
          <div className="border-t border-[color:var(--ws-line)] px-3 py-2" data-testid="build-part-focus">
            <div className="flex items-center justify-between gap-2">
              <p className="truncate font-medium capitalize text-[color:var(--ws-text)]">{sel.name}{sel.material ? <span className="text-[color:var(--ws-faint)]"> · {sel.material}</span> : null}</p>
              <button type="button" onClick={() => onSelect?.(null)} className="shrink-0 text-[11px] text-[color:var(--ws-arc)]">All parts</button>
            </div>
            {selStatus ? <p className={cn('text-[11px]', STATUS_CLASS[selStatus])} data-testid="build-part-status">{STATUS_TEXT[selStatus]}</p> : null}
            {onEdit && params.some((p) => p.node === sel.id && !isCondition(p)) ? (
              <ul className="mt-1.5" data-testid="build-part-params">
                {params.filter((p) => p.node === sel.id && !isCondition(p)).map((p) => <ParamRow key={p.id} p={p} busy={busy} onEdit={onEdit} />)}
              </ul>
            ) : null}
            <div className="mt-2"><CheckList checks={selChecks} names={names} /></div>
            {selGaps.map((g, i) => (
              <p key={i} className="mt-1 flex gap-1.5"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[color:var(--ws-amber)]" aria-hidden />{g.reason}</p>
            ))}
          </div>
        ) : onSelect && partIds.size ? (
          <p className="border-t border-[color:var(--ws-line)] px-3 py-1.5 text-[10.5px] text-[color:var(--ws-faint)]">Pick a part (in the model or under Parts) to see its checks and change it.</p>
        ) : null}
        {shows('design') && report.repair && (report.repair.changes.length > 0 || !report.repair.solved) ? (
          <div className="border-t border-[color:var(--ws-line)] px-3 py-2" data-testid="build-repair">
            <p className="font-medium text-[color:var(--ws-text)]">{report.repair.solved ? 'Kay fixed what the solvers found' : 'What still stands in the way'}</p>
            {!report.repair.solved && report.repair.blocker ? <p className="mt-1 text-[color:var(--ws-amber)]">{report.repair.blocker}</p> : null}
            {!report.repair.solved ? <ul className="mt-1 list-disc space-y-0.5 pl-4">{report.repair.remaining.slice(0, 6).map((t) => <li key={t}>{t}</li>)}</ul> : null}
            {report.repair.changes.length ? <><p className="mt-1.5 text-[color:var(--ws-faint)]">Changed</p><ul className="list-disc space-y-0.5 pl-4">{report.repair.changes.slice(0, 10).map((t, i) => <li key={i}>{t}</li>)}</ul></> : null}
          </div>
        ) : null}
        {shows('test') && report.deepCheck ? (
          <div className="border-t border-[color:var(--ws-line)] px-3 py-2" data-testid="build-deep-check">
            <p className="font-medium text-[color:var(--ws-text)]">Stress in the real solids{report.deepCheck.engine && report.deepCheck.status === 'done' ? <span className="font-normal text-[color:var(--ws-faint)]"> · {report.deepCheck.engine}</span> : null}</p>
            {report.deepCheck.status !== 'done' ? <p className="mt-0.5">Not run: {report.deepCheck.reason}</p> : null}
            {report.deepCheck.status === 'done' ? (report.deepCheck.frames ?? []).map((f, i) => (
              <div key={i} className="mt-0.5">
                <p>{f.reason ? `${f.name}: not run, ${f.reason}` : `${f.name}: solved on ${(f.elements ?? 0).toLocaleString('en-US')} elements in ${f.seconds} s`}</p>
                {(f.notes ?? []).map((t, k) => <p key={k} className="mt-0.5 flex gap-1.5"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[color:var(--ws-amber)]" aria-hidden />{t}</p>)}
              </div>
            )) : null}
            {report.deepCheck.status === 'done' && report.deepCheck.assumes ? <p className="mt-0.5 text-[10.5px] text-[color:var(--ws-faint)]">Assumes {report.deepCheck.assumes}.</p> : null}
          </div>
        ) : null}
        {shows('design') && report.questions.length > 0 && (
          <div className="border-t border-[color:var(--ws-line)] px-3 py-2" data-testid="build-questions">
            {report.questions.map((q) => (
              <p key={q.ask} className="flex gap-1.5 py-0.5 text-[color:var(--ws-text)]">
                <CircleHelp className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[color:var(--ws-arc)]" aria-hidden />
                <span>{q.ask}{q.default ? <span className="text-[color:var(--ws-faint)]"> (assuming {q.default})</span> : null}</span>
              </p>
            ))}
          </div>
        )}
        {shows('design') && onEdit && settings.length > 0 && (
          <Section title="Loads and settings" count={settings.length} open={false} testId="build-settings">
            <ul>{settings.map((p) => <ParamRow key={p.id} p={p} busy={busy} onEdit={onEdit} />)}</ul>
          </Section>
        )}
        {shows('design') && onSize && params.some((p) => p.dim === 'length' && !isCondition(p)) ? (
          <Section title="Size it with the solvers" count={params.filter((p) => p.dim === 'length' && !isCondition(p)).length} open={Boolean(lastSizing?.feasible)} testId="build-size-section">
            {lastSizing?.feasible ? <SizeResultView sizing={lastSizing} names={names} /> : null}
            <SizePanel names={names} key={params.map((p) => `${p.id}=${p.value}`).join('|')} params={params.filter((p) => p.dim === 'length' && !isCondition(p))} busy={busy} onSize={onSize} />
          </Section>
        ) : null}
        {shows('design') && buildId ? (
          <Section title="Improve overnight" open testId="build-overnight-section">
            <OvernightPanel key={buildId} buildId={buildId} onOpenBuild={onOpenBuild} />
          </Section>
        ) : null}
        {shows('design') && buildId && clientCfg.flags.worldRealPhysics ? (
          <Section title="Put it in the world" open={false} testId="build-world-physics-section">
            <WorldPhysicsPanel key={buildId} buildId={buildId} />
          </Section>
        ) : null}
        {shows('design') && buildId ? (
          <Section title="Family tree" open={false} testId="build-family-section">
            <FamilyTreePanel key={buildId} buildId={buildId} onOpenBuild={onOpenBuild} />
          </Section>
        ) : null}
        {shows('test') && onUncertainty && report.checked.length > 0 ? (
          <Section title="How sure is it?" count={report.checked.length} open={false} testId="build-uncertainty-section">
            <UncertaintyPanel names={names} key={params.map((p) => `${p.id}=${p.value}`).join('|')} busy={busy} onRun={onUncertainty} />
          </Section>
        ) : null}
        {shows('make') && !buildId && part === 'make' ? <p className="px-3 py-3">This build was not saved, so there are no files for it. Ask Kay to build it again.</p> : null}
        {shows('make') && buildId ? (
          <>
            <Section title="Files, cuts and steps" open={part === 'make'} testId="build-make-section">
              <MakeIt key={revision} buildId={buildId} />
            </Section>
            <Section title="I built it" open={false} testId="build-measure-section">
              <BuiltIt key={revision} buildId={buildId} onCorrected={onCorrected} />
            </Section>
          </>
        ) : null}
        {shows('design', 'test') && (
          <Section title={brief ? (failing.length ? 'What fails' : 'Closest to its limit') : 'Checked'} count={brief ? undefined : report.checked.length} open={!sel} testId="build-checked">
            <CheckList checks={brief ?? byUse(report.checked)} names={names} technical={!brief && part !== 'design'} />
            {brief && onSeeAll ? <button type="button" onClick={onSeeAll} className="mt-2 min-h-[32px] text-[color:var(--ws-arc)] hover:underline">See all {report.checked.length} checks</button> : null}
          </Section>
        )}
        {shows('test') && report.computed.length > 0 && (
          <Section title="Computed, not checked" count={report.computed.length} open={false} testId="build-computed">
            <ul className="space-y-1">
              {report.computed.map((c, i) => (
                <li key={`${c.solver}-${i}`}>
                  <span className="text-[color:var(--ws-text)]">{c.targetName}</span>
                  {c.outputs?.length ? <span className="ws-num block">{c.outputs.map((o) => `${o.name} ${o.value}`).join(' · ')}</span> : null}
                  {c.note ? <span className="block text-[10.5px] text-[color:var(--ws-faint)]">{c.note}</span> : null}
                </li>
              ))}
            </ul>
          </Section>
        )}
        {shows('design', 'test') && <Section title="Not checked" count={report.gaps.length} open={report.gaps.length > 0} testId="build-gaps">
          {report.gaps.length ? (
            <ul className="space-y-1">
              {report.gaps.map((g, i) => (
                <li key={`${g.target}-${g.solver || g.domain}-${i}`} className="flex gap-1.5">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[color:var(--ws-amber)]" aria-hidden />
                  <span className="min-w-0"><span className="text-[color:var(--ws-text)]">{g.targetName}</span>: {g.reason}</span>
                </li>
              ))}
            </ul>
          ) : <p>Every applicable check ran.</p>}
        </Section>}
        {shows('design') && <Section title="Parts" count={countParts(report.parts)} open={Boolean(onSelect)} testId="build-parts">
          <ul>{report.parts.map((p) => <PartRow key={p.id} p={p} depth={0} mass={mass} status={report.partStatus as Record<string, PartStatusEx> | undefined} selected={selected} onSelect={onSelect} />)}</ul>
        </Section>}
        {shows('test') && (report.assumptions.length > 0 || report.sources.length > 0) && (
          <Section title="Assumptions and sources" count={report.assumptions.length + report.sources.length} open={false} testId="build-sources">
            <ul className="space-y-1">
              {report.assumptions.map((a) => <li key={a}>· {a}</li>)}
              {report.sources.map((s, i) => (
                <li key={`${s.book}-${i}`} className="flex gap-1.5">
                  <BookOpen className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                  <span>{s.for}: {s.url ? <a href={s.url} target="_blank" rel="noreferrer" className="text-[color:var(--ws-arc)] underline underline-offset-2">{s.book}, {s.section}</a> : `${s.book}, ${s.section}`}</span>
                </li>
              ))}
            </ul>
          </Section>
        )}
      </div>
    </div>
  );
}

export default BuildReportCard;
