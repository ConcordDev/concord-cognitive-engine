'use client';

/**
 * Duct takeoff — the sheet-metal estimator inside the ConKay workshop.
 *
 * Every control here is one of the conkay_sheetmetal lens actions:
 *   duct-charts       → the chart picker (your saved shop charts, then the labelled reference charts);
 *   duct-shop-output  → Run (takeoff, cut list CSV, flat-pattern SVG + DXF, printable job sheet);
 *   save-duct-output  → Save (three private DTUs: cut list, flat patterns, job sheet).
 * Required inputs are flagged up front (checklist + * fields) before anything runs.
 * Nothing is defaulted silently: a blank field is left out and the server asks for it
 * (needs_input, shown as is), unless the user explicitly turns on suggested defaults —
 * then the server fills anything still blank (pressure class, seam, connector, stock,
 * brake radius/K by gauge) in the chart's own units only
 * because job.useDefaults was sent, labelling every default in the result
 * (defaultsApplied + to-confirm + assumptions, shown in full). Picking a reference
 * chart as the suggested default is labelled as such, and its label sits above every result.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Download, FileText, Loader2, Play, Plus, Printer, Save, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { DEMO_SIGNUP_HREF } from '@/lib/conkay/demo-api';
import {
  JOB_FIELDS, PIECE_LABELS, chartParams, downloadText, fetchDuctCharts, pieceFields, pieceInput, runShopOutput, saveShopOutput, toInput,
  type ChartPick, type DuctCharts, type FieldSpec, type FormValues, type PieceDraft, type PieceKind, type SavedOutput, type ShopOutput,
} from '@/lib/conkay/duct-api';

const KINDS = Object.keys(PIECE_LABELS) as PieceKind[];

/** Job fields the takeoff cannot run without (duct.js needs); flagged up front. */
const REQUIRED_JOB_KEYS = new Set(['pressureClass', 'seam.type', 'seam.pocket', 'seam.flange', 'connector.type', 'connector.endAllowance', 'stock.width', 'stock.length']);
interface AppliedDefault { field: string; value: unknown; why: string }

const inputCls = 'w-full rounded-md border border-[color:var(--ws-line)] bg-[color:var(--ws-deep)] px-2 py-1 text-[13px] text-[color:var(--ws-text)] placeholder:text-[color:var(--ws-faint)] focus:border-[color:var(--ws-arc)] focus:outline-none';
const btnCls = 'inline-flex items-center gap-1.5 rounded-md border border-[color:var(--ws-line-strong)] px-2.5 py-1 text-[12px] text-[color:var(--ws-text)] transition-colors hover:bg-[color:var(--ws-arc-soft)] disabled:cursor-not-allowed disabled:opacity-40';

function slug(s: string) { return s.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'duct-job'; }

function Field({ f, value, onChange, testid }: { f: FieldSpec; value: string; onChange: (v: string) => void; testid: string }) {
  const missing = f.required && value.trim() === '';
  return (
    <label className="flex flex-col gap-0.5 text-[11px] text-[color:var(--ws-muted)]">
      <span>{f.label}{f.required ? ' *' : ''}{missing ? <span className="text-[color:var(--ws-amber)]"> required</span> : ''}</span>
      {f.options ? (
        <select className={cn(inputCls, missing && 'border-[color:var(--ws-amber)]')} value={value} onChange={(e) => onChange(e.target.value)} data-testid={testid} aria-required={f.required || undefined}>
          <option value="">{f.hint ? `— ${f.hint}` : '— not given'}</option>
          {f.options.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
      ) : (
        <input className={cn(inputCls, missing && 'border-[color:var(--ws-amber)]')} inputMode="decimal" value={value} placeholder={f.hint ?? ''} onChange={(e) => onChange(e.target.value)} data-testid={testid} aria-required={f.required || undefined} />
      )}
    </label>
  );
}

export function DuctTakeoffPanel({ guest = false }: { guest?: boolean }) {
  const [charts, setCharts] = useState<DuctCharts | null>(null);
  const [chartsError, setChartsError] = useState<string | null>(null);
  const [pickValue, setPickValue] = useState('');
  const [title, setTitle] = useState('');
  const [job, setJob] = useState<FormValues>({});
  const [pieces, setPieces] = useState<PieceDraft[]>([]);
  const nextId = useRef(1);
  const [addKind, setAddKind] = useState<PieceKind>('rect_straight');
  const [busy, setBusy] = useState<null | 'run' | 'save'>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [out, setOut] = useState<ShopOutput | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [forSale, setForSale] = useState(false);
  const [useDefaults, setUseDefaults] = useState(false);
  const [defaultsNote, setDefaultsNote] = useState<string | null>(null);
  const [saved, setSaved] = useState<SavedOutput[]>([]);
  const [saveError, setSaveError] = useState<string | null>(null);
  const sheetFrame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    if (guest) return;
    let live = true;
    void fetchDuctCharts().then((r) => {
      if (!live) return;
      if (!r.ok) { setChartsError(r.error); return; }
      setCharts(r.value);
      // Default to the newest shop chart with duct construction rows; never to a reference chart.
      const shop = r.value.shop.filter((c) => c.hasDuctConstruction).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
      if (shop) setPickValue(`shop:${shop.tableId}`);
    }).catch((e: unknown) => { if (live) setChartsError(e instanceof Error ? e.message : String(e)); });
    return () => { live = false; };
  }, [guest]);

  const pick: ChartPick = useMemo(() => {
    if (pickValue.startsWith('shop:')) return { kind: 'shop', tableId: pickValue.slice(5) };
    if (pickValue.startsWith('ref:')) return { kind: 'reference', id: pickValue.slice(4) };
    return null;
  }, [pickValue]);
  const refChart = pick?.kind === 'reference' ? charts?.reference.charts.find((c) => c.id === pick.id) ?? null : null;

  const invalidate = useCallback(() => { setOut(null); setSaved([]); setSaveError(null); setRunError(null); }, []);

  const build = useCallback(() => {
    const j = toInput(JOB_FIELDS, job);
    if (!j.ok) return { ok: false as const, error: `job: ${j.error}` };
    const ps: Record<string, unknown>[] = [];
    for (const [i, p] of pieces.entries()) {
      const r = pieceInput(p);
      if (!r.ok) return { ok: false as const, error: `piece ${i + 1}: ${r.error}` };
      ps.push(r.value);
    }
    return { ok: true as const, value: { ...chartParams(pick), ...(title.trim() ? { title: title.trim() } : {}), job: { ...j.value, ...(useDefaults ? { useDefaults: true } : {}) }, pieces: ps } };
  }, [job, pieces, pick, title, useDefaults]);

  const run = useCallback(async () => {
    const b = build();
    setFormError(b.ok ? null : b.error);
    if (!b.ok) return;
    setBusy('run'); setSaved([]); setSaveError(null); setRunError(null);
    try {
      const r = await runShopOutput(b.value);
      if (r.ok) setOut(r.value); else { setOut(null); setRunError(r.error); }
    } catch (e) { setOut(null); setRunError(e instanceof Error ? e.message : String(e)); } finally { setBusy(null); }
  }, [build]);

  const save = useCallback(async () => {
    const b = build();
    if (!b.ok) { setFormError(b.error); return; }
    setBusy('save'); setSaveError(null);
    try {
      const r = await saveShopOutput({ ...b.value, forSale });
      if (r.ok) { setSaved(r.value.saved); setOut(r.value); } else setSaveError(r.error);
    } catch (e) { setSaveError(e instanceof Error ? e.message : String(e)); } finally { setBusy(null); }
  }, [build, forSale]);

  const fillSuggestedDefaults = useCallback(() => {
    // The server fills blanks in the chart's own units (the panel does not
    // know them), only because useDefaults is sent, labelling each default.
    setUseDefaults(true);
    let note = 'Suggested defaults on: anything left blank is filled by the server in the chart\'s units and labelled as a default in the result — pressure class (lowest in the chart), pittsburgh seam (pocket 1 in / 25 mm, flange 0.25 in / 6 mm), slip-and-drive connector (end allowance 1 in / 25 mm), stock 48×96 in / 1220×2440 mm, vane spacing 4 in / 100 mm, gore allowance 0.25 in / 6 mm, brake radius 1× thickness and K-factor by gauge. Anything you type overrides its default.';
    if (!pickValue && charts && !charts.shop.some((c) => c.hasDuctConstruction) && charts.reference.charts.length > 0) {
      setPickValue(`ref:${charts.reference.charts[0].id}`);
      note += ' No shop chart is saved, so the reference chart was picked as the suggested default — it is not your shop\'s chart; every result from it is labelled.';
    }
    setDefaultsNote(note);
    invalidate();
  }, [charts, pickValue, invalidate]);

  // Required inputs still missing, flagged before a run (not after a needs_input round-trip).
  const missingUpFront: string[] = [];
  if (charts && !pick && !charts.shop.some((c) => c.hasDuctConstruction)) missingUpFront.push('chart: pick a shop chart or a (labelled) reference chart');
  for (const f of JOB_FIELDS) {
    if (REQUIRED_JOB_KEYS.has(f.key) && !(job[f.key] ?? '').trim()) {
      missingUpFront.push(useDefaults ? `${f.label}: will use the suggested default` : `${f.label} *`);
    }
  }
  if (pieces.some((p) => p.kind === 'rect_elbow' && p.style === 'square_throat' && !(p.values.vaneSpacing ?? '').trim()) && !(job.vaneSpacing ?? '').trim()) {
    missingUpFront.push(useDefaults ? 'vane spacing: will use the suggested default' : 'vane spacing * (square-throat elbow)');
  }
  if (pieces.some((p) => p.kind === 'round_elbow' || p.kind === 'round_offset') && !(job.goreAllowance ?? '').trim()) {
    missingUpFront.push(useDefaults ? 'gore allowance: will use the suggested default' : 'gore allowance * (round elbow/offset)');
  }
  pieces.forEach((p, i) => {
    for (const f of pieceFields(p.kind, p.style)) {
      if (f.required && !(p.values[f.key] ?? '').trim()) missingUpFront.push(`piece ${i + 1} ${f.label} *`);
    }
  });
  if (pieces.length === 0) missingUpFront.push('at least one piece, with its sizes *');

  if (guest) {
    return (
      <section aria-label="Duct takeoff" className="ws-table ws-corners min-h-0 flex-1 overflow-y-auto rounded-xl border border-[color:var(--ws-line)] p-4 sm:p-6">
        <h1 className="ws-glow-text text-[22px] font-semibold tracking-[0.18em] text-[color:var(--ws-text)]">DUCT TAKEOFF</h1>
        <p className="mt-2 text-[13px] text-[color:var(--ws-muted)]" data-testid="duct-guest">The duct takeoff reads your saved shop charts and keeps its outputs, so it is for signed-in users. <Link href={DEMO_SIGNUP_HREF} className="text-[color:var(--ws-arc)] underline underline-offset-2">Sign up free</Link>.</p>
      </section>
    );
  }

  const complete = out?.status === 'complete' ? out : null;
  const needs = out?.status === 'needs_input' ? out : null;
  const name = slug(complete?.title || title || 'duct-job');

  return (
    <section aria-label="Duct takeoff" data-testid="duct-takeoff" className="ws-table ws-corners min-h-0 flex-1 overflow-y-auto rounded-xl border border-[color:var(--ws-line)] p-4 sm:p-6">
      <header className="mb-4">
        <h1 className="ws-glow-text text-[22px] font-semibold tracking-[0.18em] text-[color:var(--ws-text)]">DUCT TAKEOFF</h1>
        <p className="mt-1 text-[13px] text-[color:var(--ws-muted)]">An estimating takeoff on a gauge chart: flat patterns, cut list and a job sheet. Not a check against any construction standard and not a certification.</p>
      </header>

      {/* Required up front + suggested defaults */}
      <div className="ws-glass mb-3 rounded-lg p-3" data-testid="duct-required">
        <h2 className="ws-label mb-1">Required inputs</h2>
        {missingUpFront.length === 0
          ? <p className="text-[12px] text-[color:var(--ws-muted)]">Everything required is filled in. Brake radius and K-factor come from the chart, the fields below, or the suggested defaults.</p>
          : <ul className="list-disc pl-5 text-[12px] text-[color:var(--ws-amber)]">{missingUpFront.map((m, i) => <li key={i}>{m}</li>)}</ul>}
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <button type="button" className={btnCls} data-testid="duct-fill-defaults" onClick={fillSuggestedDefaults}>Use suggested defaults</button>
          <label className="flex items-center gap-1.5 text-[12px] text-[color:var(--ws-muted)]">
            <input type="checkbox" checked={useDefaults} data-testid="duct-use-defaults" onChange={(e) => { setUseDefaults(e.target.checked); invalidate(); }} />
            server fills anything still blank with a labelled default (pressure class, seam, connector, stock, brake radius &amp; K-factor by gauge)
          </label>
        </div>
        {defaultsNote && <p className="mt-2 rounded-md border border-[color:var(--ws-amber)] bg-[color:var(--ws-amber-soft)] p-2 text-[12px] text-[color:var(--ws-text)]" data-testid="duct-defaults-note">{defaultsNote}</p>}
      </div>

      {/* Chart */}
      <div className="ws-glass mb-3 rounded-lg p-3">
        <h2 className="ws-label mb-2">Chart</h2>
        {!charts && !chartsError && <p className="text-[12px] text-[color:var(--ws-muted)]"><Loader2 className="mr-1 inline h-3 w-3 animate-spin" aria-hidden />Loading your charts…</p>}
        {chartsError && <p role="alert" className="text-[12px] text-[color:var(--ws-red)]">Charts could not be listed: {chartsError}</p>}
        {charts && (
          <>
            <select className={inputCls} value={pickValue} onChange={(e) => { setPickValue(e.target.value); invalidate(); }} data-testid="duct-chart">
              <option value="">— no chart picked (the server uses your newest galvanized chart, if any)</option>
              {charts.shop.length > 0 && (
                <optgroup label="Your shop charts">
                  {charts.shop.map((c) => <option key={c.tableId} value={`shop:${c.tableId}`} disabled={!c.hasDuctConstruction}>{c.name} ({c.material}){c.hasDuctConstruction ? '' : ' — no duct construction rows'}</option>)}
                </optgroup>
              )}
              {charts.reference.charts.length > 0 && (
                <optgroup label="Reference charts (not shop values)">
                  {charts.reference.charts.map((c) => <option key={c.id} value={`ref:${c.id}`}>Reference: {c.cite} ({c.scope}), {c.material}</option>)}
                </optgroup>
              )}
            </select>
            {charts.shopError && <p className="mt-1 text-[12px] text-[color:var(--ws-amber)]">{charts.shopError}</p>}
            {charts.shop.length === 0 && <p className="mt-1 text-[12px] text-[color:var(--ws-muted)]">You have no saved shop chart. Save one with the gauge tools, or pick a reference chart to try a takeoff.</p>}
            {!charts.reference.available && <p className="mt-1 text-[12px] text-[color:var(--ws-muted)]" data-testid="duct-no-reference">Reference charts: {charts.reference.reason}</p>}
            <p className="mt-1 text-[11px] text-[color:var(--ws-faint)]">Rule: {charts.rule}.</p>
            {refChart && (
              <div className="mt-2 rounded-md border border-[color:var(--ws-amber)] bg-[color:var(--ws-amber-soft)] p-2 text-[12px] text-[color:var(--ws-amber)]" data-testid="duct-reference-label">
                <p className="font-semibold">{refChart.label}</p>
                <p className="mt-1 text-[color:var(--ws-text)]">Covers {Object.entries(refChart.coverage).map(([shape, cv]) => `${shape} up to ${cv.maxSizeIn} in at ${cv.pressureClasses.join(', ')} in w.g.`).join('; ')}. Reinforcement: {refChart.reinforcement}. Anything outside that comes back asking for your shop&rsquo;s chart. It gives no brake radius or K-factor: enter your brake&rsquo;s.</p>
              </div>
            )}
          </>
        )}
      </div>

      {/* Job */}
      <div className="ws-glass mb-3 rounded-lg p-3">
        <h2 className="ws-label mb-2">Job</h2>
        <label className="mb-2 flex flex-col gap-0.5 text-[11px] text-[color:var(--ws-muted)]">
          <span>title</span>
          <input className={inputCls} value={title} placeholder="blank = Duct job" onChange={(e) => { setTitle(e.target.value); invalidate(); }} data-testid="duct-title" />
        </label>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
          {JOB_FIELDS.map((f) => (
            <Field key={f.key} f={REQUIRED_JOB_KEYS.has(f.key) ? { ...f, required: true } : f} value={job[f.key] ?? ''} testid={`duct-job-${f.key}`} onChange={(v) => { setJob((j) => ({ ...j, [f.key]: v })); invalidate(); }} />
          ))}
        </div>
        <p className="mt-2 text-[11px] text-[color:var(--ws-faint)]">Lengths are in the chart&rsquo;s units. Blank fields are not sent: the server asks for what it needs and lists every default it applied.</p>
      </div>

      {/* Pieces */}
      <div className="ws-glass mb-3 rounded-lg p-3">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <h2 className="ws-label mr-auto">Pieces</h2>
          <select className={cn(inputCls, 'w-auto')} value={addKind} onChange={(e) => setAddKind(e.target.value as PieceKind)} data-testid="duct-add-kind">
            {KINDS.map((k) => <option key={k} value={k}>{PIECE_LABELS[k]}</option>)}
          </select>
          <button type="button" className={btnCls} data-testid="duct-add-piece"
            onClick={() => { setPieces((ps) => [...ps, { id: nextId.current++, kind: addKind, ...(addKind === 'rect_elbow' ? { style: 'radius' } : {}), values: {} }]); invalidate(); }}>
            <Plus className="h-3.5 w-3.5" aria-hidden /> Add piece
          </button>
        </div>
        {pieces.length === 0 && <p className="text-[12px] text-[color:var(--ws-muted)]">No pieces yet.</p>}
        <ol className="flex flex-col gap-2">
          {pieces.map((p, i) => (
            <li key={p.id} className="rounded-md border border-[color:var(--ws-line)] p-2" data-testid={`duct-piece-${i + 1}`}>
              <div className="mb-1.5 flex flex-wrap items-center gap-2 text-[12px] text-[color:var(--ws-text)]">
                <span className="font-semibold">{i + 1}. {PIECE_LABELS[p.kind]}</span>
                {p.kind === 'rect_elbow' && (
                  <select className={cn(inputCls, 'w-auto')} value={p.style} data-testid={`duct-piece-${i + 1}-style`}
                    onChange={(e) => { const style = e.target.value; setPieces((ps) => ps.map((x) => (x.id === p.id ? { ...x, style, values: {} } : x))); invalidate(); }}>
                    <option value="radius">radius throat</option>
                    <option value="square_throat">square throat with vanes</option>
                  </select>
                )}
                <input className={cn(inputCls, 'ml-auto w-40')} placeholder="label (optional)" value={p.values.label ?? ''} data-testid={`duct-piece-${i + 1}-label`}
                  onChange={(e) => { const v = e.target.value; setPieces((ps) => ps.map((x) => (x.id === p.id ? { ...x, values: { ...x.values, label: v } } : x))); invalidate(); }} />
                <button type="button" className={btnCls} aria-label={`Remove piece ${i + 1}`} data-testid={`duct-piece-${i + 1}-remove`}
                  onClick={() => { setPieces((ps) => ps.filter((x) => x.id !== p.id)); invalidate(); }}>
                  <Trash2 className="h-3.5 w-3.5" aria-hidden />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                {pieceFields(p.kind, p.style).map((f) => (
                  <Field key={f.key} f={f} value={p.values[f.key] ?? ''} testid={`duct-piece-${i + 1}-${f.key}`}
                    onChange={(v) => { setPieces((ps) => ps.map((x) => (x.id === p.id ? { ...x, values: { ...x.values, [f.key]: v } } : x))); invalidate(); }} />
                ))}
              </div>
            </li>
          ))}
        </ol>
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <button type="button" className={cn(btnCls, 'border-[color:var(--ws-arc)] text-[color:var(--ws-arc)]')} disabled={busy !== null || pieces.length === 0} onClick={() => void run()} data-testid="duct-run">
          {busy === 'run' ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Play className="h-3.5 w-3.5" aria-hidden />} Run takeoff
        </button>
        {formError && <p role="alert" className="text-[12px] text-[color:var(--ws-red)]" data-testid="duct-form-error">{formError}</p>}
        {runError && <p role="alert" className="text-[12px] text-[color:var(--ws-red)]" data-testid="duct-run-error">{runError}</p>}
      </div>

      {needs && (
        <div className="ws-glass mb-3 rounded-lg border border-[color:var(--ws-amber)] p-3" data-testid="duct-needs">
          <h2 className="ws-label mb-1 text-[color:var(--ws-amber)]">Needs input</h2>
          <p className="mb-2 text-[13px] text-[color:var(--ws-text)]">{needs.message}</p>
          <ul className="list-disc pl-5 text-[12px] text-[color:var(--ws-muted)]">
            {needs.needs.map((n, i) => <li key={i}><span className="font-mono text-[color:var(--ws-text)]">{n.field}</span>: {n.why}</li>)}
          </ul>
          {((needs as { defaultsApplied?: AppliedDefault[] }).defaultsApplied?.length ?? 0) > 0 && (
            <p className="mt-2 text-[12px] text-[color:var(--ws-amber)]" data-testid="duct-needs-defaults">
              Defaults already applied (explicitly requested): {(needs as { defaultsApplied?: AppliedDefault[] }).defaultsApplied!.map((d) => `${d.field} = ${String(d.value)}`).join('; ')}
            </p>
          )}
        </div>
      )}

      {complete && (
        <div className="flex flex-col gap-3" data-testid="duct-result">
          {complete.takeoff.label && (
            <p className="rounded-md border border-[color:var(--ws-amber)] bg-[color:var(--ws-amber-soft)] p-2 text-[13px] font-semibold text-[color:var(--ws-amber)]" data-testid="duct-result-label">{complete.takeoff.label}</p>
          )}
          <div className="ws-glass rounded-lg p-3">
            <h2 className="ws-label mb-1">Chart used</h2>
            <p className="text-[13px] text-[color:var(--ws-text)]">{complete.takeoff.chart.name} ({complete.takeoff.chart.material}) — {complete.takeoff.chart.source.citation}</p>
            {complete.takeoff.chart.from && <p className="text-[12px] text-[color:var(--ws-muted)]">{complete.takeoff.chart.from}</p>}
            {complete.takeoff.chart.referenceNotUsed && <p className="text-[12px] text-[color:var(--ws-muted)]" data-testid="duct-reference-not-used">Your shop chart was used instead of the reference chart {complete.takeoff.chart.referenceNotUsed}.</p>}
          </div>

          {((complete.takeoff as { defaultsApplied?: AppliedDefault[] }).defaultsApplied?.length ?? 0) > 0 && (
            <div className="ws-glass rounded-lg border border-[color:var(--ws-amber)] p-3" data-testid="duct-defaults-applied">
              <h2 className="ws-label mb-1 text-[color:var(--ws-amber)]">Defaults used — confirm before fabrication</h2>
              <ul className="list-disc pl-5 text-[12px] text-[color:var(--ws-text)]">
                {(complete.takeoff as { defaultsApplied?: AppliedDefault[] }).defaultsApplied!.map((d, i) => (
                  <li key={i}><span className="font-mono">{d.field}</span> = {String(d.value)} <span className="text-[color:var(--ws-muted)]">— {d.why}</span></li>
                ))}
              </ul>
            </div>
          )}

          <div className="ws-glass rounded-lg p-3" data-testid="duct-to-confirm">
            <h2 className="ws-label mb-1">To confirm before fabrication</h2>
            <ul className="flex flex-col gap-1 text-[12px]">
              {complete.toConfirm.map((c, i) => (
                <li key={i}><span className={cn('mr-1 rounded px-1 text-[10px] uppercase', c.kind === 'missing' ? 'bg-[color:var(--ws-red-soft)] text-[color:var(--ws-red)]' : c.kind === 'default' ? 'bg-[color:var(--ws-amber-soft)] text-[color:var(--ws-amber)]' : 'bg-[color:var(--ws-arc-soft)] text-[color:var(--ws-arc)]')}>{c.kind}</span>
                  <span className="text-[color:var(--ws-text)]">{c.item}</span>{c.value ? `: ${c.value}` : ''} <span className="text-[color:var(--ws-muted)]">— {c.why}</span></li>
              ))}
            </ul>
          </div>

          <div className="ws-glass rounded-lg p-3">
            <h2 className="ws-label mb-1">Totals</h2>
            <p className="text-[13px] text-[color:var(--ws-text)]" data-testid="duct-totals">
              {complete.takeoff.totals.sheets} sheets · scrap {complete.takeoff.totals.scrapPercent ?? '—'}% · weight {complete.takeoff.totals.weight.unavailable ? `unavailable (${complete.takeoff.totals.weight.reason})` : `${complete.takeoff.totals.weight.parts} ${complete.takeoff.totals.weight.units} in parts, ${complete.takeoff.totals.weight.sheets} ${complete.takeoff.totals.weight.units} in sheets`}
            </p>
            {complete.takeoff.totals.doesNotFit?.length ? <p className="text-[12px] text-[color:var(--ws-red)]">Larger than the stock sheet (not counted): {complete.takeoff.totals.doesNotFit.join(', ')}</p> : null}
            <table className="mt-2 w-full text-left text-[12px]">
              <thead className="text-[color:var(--ws-muted)]"><tr><th className="pr-2">#</th><th className="pr-2">piece</th><th className="pr-2">qty</th><th className="pr-2">gauge</th><th>reinforcement</th></tr></thead>
              <tbody className="text-[color:var(--ws-text)]">
                {complete.takeoff.pieces.map((p) => (
                  <tr key={p.piece}><td className="pr-2">{p.piece}</td><td className="pr-2">{p.label || p.kind}</td><td className="pr-2">{p.qty}</td><td className="pr-2">{p.gauge.gauge} ({p.gauge.thickness} {complete.takeoff.units.length})</td>
                    <td>{p.reinforcement.none ? `none — ${p.reinforcement.from}` : `${p.reinforcement.class ?? ''}${p.reinforcement.spacing ? ` @ ${p.reinforcement.spacing}` : ''} — ${p.reinforcement.from}`}</td></tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="ws-glass rounded-lg p-3">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <h2 className="ws-label mr-auto">Flat patterns ({complete.drawing.parts} parts on {complete.drawing.sheets} sheets)</h2>
              <button type="button" className={btnCls} data-testid="duct-download-dxf" onClick={() => downloadText(`${name}-flat-patterns.dxf`, complete.drawing.dxf, 'application/dxf')}><Download className="h-3.5 w-3.5" aria-hidden /> DXF</button>
              <button type="button" className={btnCls} data-testid="duct-download-svg" onClick={() => downloadText(`${name}-flat-patterns.svg`, complete.drawing.svg, 'image/svg+xml')}><Download className="h-3.5 w-3.5" aria-hidden /> SVG</button>
              <button type="button" className={btnCls} data-testid="duct-download-csv" onClick={() => downloadText(`${name}-cut-list.csv`, complete.cutList.csv, 'text/csv')}><FileText className="h-3.5 w-3.5" aria-hidden /> Cut list CSV</button>
            </div>
            {/* An <img> renders the server's SVG without running anything in it. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img alt="Flat patterns nested on stock sheets" data-testid="duct-svg" className="w-full rounded bg-white" src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(complete.drawing.svg)}`} />
          </div>

          <div className="ws-glass rounded-lg p-3">
            <div className="mb-2 flex items-center gap-2">
              <h2 className="ws-label mr-auto">Job sheet</h2>
              <button type="button" className={btnCls} data-testid="duct-print" onClick={() => sheetFrame.current?.contentWindow?.print()}><Printer className="h-3.5 w-3.5" aria-hidden /> Print</button>
              <button type="button" className={btnCls} data-testid="duct-download-sheet" onClick={() => downloadText(`${name}-job-sheet.html`, complete.jobSheet.html, 'text/html')}><Download className="h-3.5 w-3.5" aria-hidden /> HTML</button>
            </div>
            {/* No allow-scripts: the sheet is static HTML; allow-modals lets the print dialog open. */}
            <iframe ref={sheetFrame} title="Job sheet" data-testid="duct-job-sheet" sandbox="allow-same-origin allow-modals" srcDoc={complete.jobSheet.html} className="h-[480px] w-full rounded bg-white" />
          </div>

          <details className="ws-glass rounded-lg p-3" data-testid="duct-assumptions" open>
            <summary className="ws-label cursor-pointer">Assumptions and formulas</summary>
            <ul className="mt-2 list-disc pl-5 text-[12px] text-[color:var(--ws-text)]">
              {complete.takeoff.assumptions.map((a, i) => <li key={i}>{a}</li>)}
            </ul>
            <ul className="mt-2 text-[12px] text-[color:var(--ws-muted)]">
              {Object.entries(complete.takeoff.formulas).map(([k, v]) => <li key={k}><span className="text-[color:var(--ws-text)]">{k}</span>: <span className="font-mono">{v}</span></li>)}
              {complete.takeoff.pieces.flatMap((p) => p.formulas.map((f, i) => <li key={`${p.piece}-${i}`}><span className="text-[color:var(--ws-text)]">piece {p.piece} {f.name}</span>: <span className="font-mono">{f.formula}</span></li>))}
            </ul>
          </details>

          <div className="ws-glass rounded-lg p-3">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="ws-label mr-auto">Keep the outputs</h2>
              <label className="flex items-center gap-1.5 text-[12px] text-[color:var(--ws-muted)]">
                <input type="checkbox" checked={forSale} onChange={(e) => setForSale(e.target.checked)} data-testid="duct-for-sale" /> allow me to list them for sale later
              </label>
              <button type="button" className={btnCls} disabled={busy !== null} onClick={() => void save()} data-testid="duct-save">
                {busy === 'save' ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Save className="h-3.5 w-3.5" aria-hidden />} Save as private DTUs
              </button>
            </div>
            {saveError && <p role="alert" className="mt-1 text-[12px] text-[color:var(--ws-red)]" data-testid="duct-save-error">{saveError}</p>}
            {saved.length > 0 && (
              <ul className="mt-2 text-[12px] text-[color:var(--ws-text)]" data-testid="duct-saved">
                {saved.map((s) => <li key={s.dtuId}>{s.title} — <span className="font-mono text-[color:var(--ws-muted)]">{s.dtuId}</span></li>)}
              </ul>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
