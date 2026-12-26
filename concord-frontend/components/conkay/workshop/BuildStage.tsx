'use client';

/**
 * BuildStage — the design, and nothing on top of it. useBuildTable works out
 * what is on the table once; the stage draws the model and everything about it
 * (verdict, parts, sizes, results, runs) goes to the side panel on a desktop or
 * the drawer under the model on a phone. In Test and Make the same model stays
 * put and only the panel changes.
 */

import { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { Eye, EyeOff, Hammer, Loader2, Save } from 'lucide-react';
import { cn } from '@/lib/utils';
import { ThreadLine } from '@/components/threads/ThreadLine';
import { DISPLAY_LABELS, VIEW_LABELS, utilizationColor, type DisplayMode, type ViewPreset } from '@/lib/conkay/beam-view';
import { DEMO_SIGNUP_HREF } from '@/lib/conkay/demo-api';
import { isBuildReport } from '@/lib/conkay/build-report';
import { hasWebGL2 } from '@/lib/maplibre/webgl';
import { studyIsOnTable, viewportTitle } from '@/lib/conkay/viewport-state';
import { DesignPane, StartScreen } from '../workspace/DesignPane';
import { StudyCards } from '../workspace/StudyCards';
import { ParameterPanel } from '../workspace/ParameterPanel';
import type { BeamCallouts } from '../workspace/BeamViewport';
import { BuildReportCard } from './BuildReportCard';
import type { SheetTab } from './PhoneSheet';
import type { PlaceId } from './places';
import type { LiveBuild as LiveBuildState, WorkshopController } from './useWorkshopController';

const TableLoading = ({ label }: { label: string }) => <div className="flex h-full items-center justify-center text-sm text-[color:var(--ws-muted)]"><Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden /> {label}</div>;
const BeamViewport = dynamic(() => import('../workspace/BeamViewport'), { ssr: false, loading: () => <TableLoading label="Loading the model…" /> });
const MeshArtifactView = dynamic(() => import('@/components/chat/MeshArtifactView'), { ssr: false, loading: () => <TableLoading label="Loading model…" /> });

export interface Summary { text: string; tone?: 'go' | 'bad' | 'warn' }

/** What is on the table, and everything there is to say about it. Each block is drawn once. */
export function useBuildTable(c: WorkshopController, place: PlaceId, phone: boolean, onSeeChecks: () => void) {
  const { inputs, setInputs, result, ws, status, busy, design, viewMesh, build } = c;
  const report = build?.report && isBuildReport(build.report) ? build.report : null;
  const fresh = Boolean(result) && !ws.stale;
  const callouts: BeamCallouts | null = useMemo(() => (
    result && fresh ? {
      maxStressMPa: result.maxStressMPa,
      maxDeflectionMm: result.maxDeflectionMm,
      safetyFactor: result.safetyFactor,
      // A stated required SF governs the verdict when the server computed one.
      pass: result.safetyCheck?.stated && result.safetyCheck.pass !== null ? result.safetyCheck.pass : result.pass,
      solveKey: String(result.jobId ?? result.updatedAt),
    } : null
  ), [result, fresh]);
  const meshOk = Boolean(viewMesh && ((Array.isArray(viewMesh.positions) && Array.isArray(viewMesh.indices) && viewMesh.positions.length >= 9) || (typeof viewMesh.url === 'string' && /^\/api\/media\/[^/]+\/stream$/.test(viewMesh.url))));
  const blankTable = c.blank && !design && !viewMesh && !report;
  const studyShown = !viewMesh && !report && !blankTable && !design;

  const params = (
    <div className="px-3 pb-3 pt-2">
      <p className="ws-label mb-2">Sizes, load and material</p>
      <ParameterPanel ref={c.paramRef} inputs={inputs} materials={c.materials} onChange={setInputs} />
      <button type="button" onClick={() => void c.send('run fea')} title={busy ? 'Kay is busy — this queues and runs next' : undefined}
        className="mt-3 flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-md bg-[color:var(--ws-arc)] text-[13px] font-semibold text-[color:var(--ws-void)] transition-[filter] hover:brightness-110 disabled:opacity-60">
        {status === 'solving' && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />} Run FEA
      </button>
    </div>
  );
  const starting = studyShown && ws.fresh && status !== 'loading';
  const readouts = (
    <div className="space-y-2 px-3 py-3">
      {starting && <p className="text-[13px] text-[color:var(--ws-muted)]">Just need a beam? Size one here.</p>}
      {ws.notice && <p role="status" className="ws-glass flex w-fit items-center gap-1.5 rounded-md px-2 py-1 text-xs text-[color:var(--ws-amber)]"><Loader2 className="h-3 w-3 animate-spin" aria-hidden /> {ws.notice}</p>}
      {ws.error && status === 'error' && <p role="alert" className="ws-glass w-fit rounded-md px-2 py-1 text-xs text-[color:var(--ws-red)]">{ws.error}</p>}
      <StudyCards
        compact
        result={result} stale={ws.stale} status={status} onRun={() => void c.send('run fea')} keeping={c.keeping}
        onKeep={() => { if (c.guest) c.router.push(DEMO_SIGNUP_HREF); else void c.keep(); }}
        keepLabel={c.guest ? 'Create an account to keep it' : undefined}
      />
    </div>
  );
  const part = place === 'test' ? 'test' : place === 'make' ? 'make' : 'design';
  const reportCard = report && (
    <BuildReportCard key={part} headlineShown={phone} part={part} onSeeAll={onSeeChecks} report={report} title={build?.title} onClose={() => { c.setBuild(null); c.setViewMesh(null); c.setSelectedPart(null); }}
      selected={c.selectedPart} onSelect={c.setSelectedPart} onEdit={c.editBuild} onSize={c.sizeBuild} onUncertainty={c.checkUncertainty} lastSizing={build?.sizing ?? null} busy={c.buildBusy}
      stepHref={build?.buildId ? `/api/conkay/build/${encodeURIComponent(build.buildId)}/step` : undefined} buildId={build?.buildId ?? undefined} onCorrected={c.showBuild} onOpenBuild={(id) => { void c.openBuild(id); }}
      className="border-0 bg-transparent" />
  );
  const partList = viewMesh?.partList ?? viewMesh?.partRanges ?? [];
  const model = viewMesh && !report && (
    <div className="flex flex-col gap-3 px-3 py-3 text-[13px] text-[color:var(--ws-muted)]">
      {!c.liveBuild && <p>A 3D model only: no solver has checked it. Ask Kay to build it for real and she will.</p>}
      {partList.length > 0 && (
        <ul className="space-y-1.5">{partList.map((p, i) => <li key={i} className="flex justify-between gap-3"><span className="min-w-0 truncate text-[color:var(--ws-text)]">{p.name}</span><span className="ws-num shrink-0 text-[12px]">{sizeText(p.size_mm)}</span></li>)}</ul>
      )}
      <button type="button" data-testid="viewport-back" onClick={() => c.setViewMesh(null)} className="min-h-[36px] self-start rounded-md border border-[color:var(--ws-line-strong)] px-3 text-[color:var(--ws-arc)]">Back to study</button>
    </div>
  );
  const runs = c.runs.length && (studyShown || report) ? <RunHistory c={c} /> : null;
  const viewButtons = studyShown && (
    <>
      <Segmented label="View" value={c.view} options={(Object.keys(VIEW_LABELS) as ViewPreset[]).map((v) => [v, VIEW_LABELS[v]])} onChange={(v) => c.setView(v as ViewPreset)} />
      <Segmented label="Display" value={c.display} options={(Object.keys(DISPLAY_LABELS) as DisplayMode[]).map((v) => [v, DISPLAY_LABELS[v]])} onChange={(v) => c.setDisplay(v as DisplayMode)} />
    </>
  );
  const summary: Summary = report
    ? { text: report.headline, tone: report.verdict === 'passes_checked' ? 'go' : report.verdict === 'fails' ? 'bad' : 'warn' }
    : c.liveBuild ? { text: liveText(c.liveBuild, viewMesh?.partRanges?.length ?? c.liveBuild.parts ?? 0) }
    : design ? { text: viewportTitle(c.table) || 'Design' }
    : viewMesh ? { text: String(viewMesh.title || 'Model') }
    : blankTable ? { text: 'Nothing here yet: tell Kay what to build' }
    : status === 'solving' ? { text: 'Solving…' }
    : starting ? { text: 'Just need a beam? Size one here' }
    : callouts ? { text: `${callouts.pass ? 'Passes' : 'Fails'} · SF ${callouts.safetyFactor.toFixed(2)} · ${callouts.maxStressMPa.toFixed(1)} MPa · δ ${callouts.maxDeflectionMm.toFixed(2)} mm`, tone: callouts.pass ? 'go' : 'bad' }
    : { text: ws.stale ? 'Changed since the last solve: run it again' : 'Set it up, then run FEA', tone: 'warn' };

  const label = place === 'test' ? 'Results' : place === 'make' ? 'Make it' : 'Design';
  const main = reportCard || model || (studyShown ? readouts : null);
  /** Desktop: one scrolling page. */
  const panel = <>{main || <p className="px-3 py-4 text-[13px] leading-relaxed text-[color:var(--ws-muted)]">{summary.text}.</p>}{studyShown && params}{runs}</>;
  /** Phone: the same blocks as tabs in the drawer. */
  const tabs: SheetTab[] = !phone ? [] : [
    ...(main ? [{ id: 'main', label: studyShown ? 'Results' : label, content: <>{main}{runs}</> }] : []),
    ...(studyShown ? [
      { id: 'parameters', label: 'Sizes', content: params },
      { id: 'view', label: 'View', content: <div className="flex flex-col items-start gap-3 p-3">{viewButtons}</div> },
    ] : []),
  ];
  return { report, fresh, callouts, meshOk, blankTable, studyShown, viewButtons, summary, panel, tabs, label };
}

export type BuildTable = ReturnType<typeof useBuildTable>;

export function BuildStage({ c, t, phone, tight = false, onPickPart, onDimFocus }: {
  c: WorkshopController; t: BuildTable; phone: boolean;
  /** The phone drawer is open: give the model every line there is. */
  tight?: boolean;
  /** A part was picked in the model (its checks and sizes are in the panel). */
  onPickPart: () => void;
  /** A dimension was picked in the model. */
  onDimFocus: () => void;
}) {
  const { inputs, setInputs, status, busy, design, viewMesh, ws } = c;
  // The model view is 3D. A browser with WebGL off threw on the first draw
  // and took the whole Workshop (and Kay's answer) down with it; check
  // first and say so in its place. The checks and numbers are in the panel.
  const [gl, setGl] = useState<boolean | null>(null);
  useEffect(() => { setGl(hasWebGL2()); }, []);
  const noGl = gl === false;
  const { report, fresh, callouts, meshOk, blankTable, studyShown } = t;
  const tableTitle = viewportTitle(c.table);
  const studyOnTable = studyIsOnTable(c.table);
  const led = status === 'solving' || c.buildBusy ? 'bg-[color:var(--ws-amber)] animate-pulse' : t.summary.tone === 'go' ? 'bg-[color:var(--ws-go)]' : t.summary.tone === 'bad' ? 'bg-[color:var(--ws-red)]' : 'bg-[color:var(--ws-faint)]';
  const pick = (id: string | null) => { c.setSelectedPart(id); if (id) onPickPart(); };
  return (
    <section aria-label="Study viewport" className="flex min-h-0 min-w-0 flex-1 flex-col">
      {report && c.build?.buildId && !c.guest ? <ThreadLine on={`conkay.design:${c.build.buildId}`} stamp={report.headline} /> : null}
      <div className="ws-table relative min-h-[180px] flex-1 overflow-hidden">
        <div className={cn('absolute inset-x-0 top-0 z-10 flex items-center justify-between gap-2 px-3 py-2', tight && 'hidden')}>
          <div className="flex min-w-0 items-center gap-2">
            <span className={cn('h-2 w-2 shrink-0 rounded-full', led)} aria-hidden />
            {blankTable ? (
              <span className="min-w-0 max-w-[16rem] truncate text-sm font-medium text-[color:var(--ws-text)]" data-testid="viewport-model-title">New design</span>
            ) : !studyOnTable ? (
              <span className="min-w-0 max-w-[16rem] truncate text-sm font-medium capitalize text-[color:var(--ws-text)]" data-testid="viewport-model-title">{tableTitle || 'ConKay model'}</span>
            ) : (
              <input value={inputs.name} onChange={(e) => setInputs({ ...inputs, name: e.target.value.slice(0, 80) })} aria-label="Study name"
                className="min-w-0 max-w-[16rem] truncate bg-transparent text-sm font-medium tracking-wide text-[color:var(--ws-text)] focus:outline-none focus:ring-1 focus:ring-[color:var(--ws-line-strong)]" />
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {studyShown && !phone && <div className="hidden items-center gap-1.5 xl:flex">{t.viewButtons}</div>}
            <button type="button" onClick={() => c.setShowDims((v) => !v)} aria-pressed={c.showDims} title={c.showDims ? 'Hide dimensions' : 'Show dimensions'} aria-label={c.showDims ? 'Hide dimensions' : 'Show dimensions'} className="rounded-md p-1.5 text-[color:var(--ws-muted)] hover:bg-[color:var(--ws-arc-soft)] hover:text-[color:var(--ws-arc)]">
              {c.showDims ? <Eye className="h-4 w-4" aria-hidden /> : <EyeOff className="h-4 w-4" aria-hidden />}
            </button>
            <button type="button" onClick={() => void c.openSave()} disabled={busy || !studyOnTable} title={studyOnTable ? 'Save model' : 'Save applies to the beam study — a design/build on the table is already saved under its own name'} aria-label="Save model" aria-expanded={c.saveOpen} className="rounded-md p-1.5 text-[color:var(--ws-muted)] hover:bg-[color:var(--ws-arc-soft)] hover:text-[color:var(--ws-arc)] disabled:opacity-50">
              <Save className="h-4 w-4" aria-hidden />
            </button>
          </div>
        </div>
        {studyShown && !phone && <div className="absolute left-3 top-11 z-10 flex flex-wrap gap-1.5 xl:hidden">{t.viewButtons}</div>}
        {c.saveOpen && <SaveStrip c={c} />}
        {c.buildError ? <p role="alert" className="absolute inset-x-3 top-12 z-20 rounded-md border border-[color:var(--ws-line-strong)] bg-[color:var(--ws-deep)] px-3 py-2 text-[12px] text-[color:var(--ws-amber)]">{c.buildError}</p> : null}

        {design && <DesignPane design={design} onClose={() => c.setDesign(null)} />}
        {!report && c.liveBuild ? <LiveBuildStrip live={c.liveBuild} parts={viewMesh?.partRanges?.length ?? c.liveBuild.parts ?? 0} /> : null}
        {!design && !viewMesh && !report && !c.liveBuild && (blankTable || ws.fresh) && status !== 'loading' && (
          <StartScreen busy={false} onPick={(x) => void c.send(x)} onBeam={() => { c.setBlank(false); ws.startBeam(); }} />
        )}
        {gl === null && !blankTable && !design ? (
          <TableLoading label="Loading the model…" />
        ) : noGl && ((viewMesh && meshOk) || !(report || blankTable || design)) ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-6 text-center" role="status" data-testid="stage-no-webgl">
            {report ? <p className={cn('text-[clamp(1.25rem,3vw,2rem)] font-semibold leading-tight', t.summary.tone === 'go' ? 'text-[color:var(--ws-go)]' : t.summary.tone === 'bad' ? 'text-[color:var(--ws-red)]' : 'text-[color:var(--ws-amber)]')}>{t.summary.text}</p> : null}
            <p className="max-w-md text-[13px] text-[color:var(--ws-muted)]">The 3D model needs WebGL, which this browser has turned off. Every check and number is {phone ? 'below' : 'beside'} the table.</p>
          </div>
        ) : viewMesh && meshOk ? (
          <MeshArtifactView
            positions={viewMesh.positions} indices={viewMesh.indices} url={viewMesh.url} color={viewMesh.color} title={viewMesh.title}
            units={viewMesh.units} geometryUnits={viewMesh.geometryUnits} bbox_mm={viewMesh.bbox_mm} scaleNote={viewMesh.scaleNote}
            extents_mm={viewMesh.extents_mm} partList={viewMesh.partList} partRanges={viewMesh.partRanges} engineering={viewMesh.engineering}
            partStatus={report?.partStatus ?? c.liveBuild?.partStatus} selectedPart={report ? c.selectedPart : undefined} onPickPart={report ? pick : undefined}
            blueprint={!report && !!c.liveBuild} bare={tight} startWithDims={!phone} className={cn('absolute inset-x-0 bottom-0', tight ? 'top-0' : 'top-11')} testId="viewport-model" partsPanel={false}
          />
        ) : report ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-6 text-center" data-testid="stage-no-shape">
            <p className={cn('text-[clamp(1.25rem,3vw,2rem)] font-semibold leading-tight', t.summary.tone === 'go' ? 'text-[color:var(--ws-go)]' : t.summary.tone === 'bad' ? 'text-[color:var(--ws-red)]' : 'text-[color:var(--ws-amber)]')}>{t.summary.text}</p>
            <p className="max-w-md text-[13px] text-[color:var(--ws-muted)]">This one has no shape to draw. Its checks and settings are {phone ? 'below' : 'beside'}.</p>
          </div>
        ) : blankTable || design ? (
          <div data-testid="viewport-blank" className="absolute inset-0" aria-label="Blank design table" />
        ) : (
          <BeamViewport
            dims={inputs.dims} support={inputs.support} utilization={c.utilization} view={c.view} display={c.display} showDims={c.showDims}
            leftInset={0} solving={status === 'solving'} callouts={callouts}
            onDimFocus={(key) => { onDimFocus(); requestAnimationFrame(() => requestAnimationFrame(() => c.paramRef.current?.focus(key))); }}
          />
        )}
        {studyShown && fresh && !phone && c.utilization && (c.display === 'stress' || c.display === 'wire-stress') && (
          <div className="absolute bottom-3 left-3 z-10 flex items-center gap-1.5 rounded-md bg-[color:var(--ws-glass)] px-2 py-1">
            <span className="text-[11px] text-[color:var(--ws-muted)]">Utilization</span>
            <span className="h-1.5 w-16 rounded" style={{ background: `linear-gradient(90deg, ${utilizationColor(0)}, ${utilizationColor(0.5)}, ${utilizationColor(0.8)}, ${utilizationColor(1)})` }} aria-hidden />
            <span className="ws-num text-[10px] text-[color:var(--ws-muted)]">0–100%</span>
          </div>
        )}
      </div>
    </section>
  );
}

/** Make, with nothing on the table to make. */
export function NothingToMake({ onWork, onDuct }: { onWork: () => void; onDuct: () => void }) {
  const b = 'min-h-[40px] rounded-md border border-[color:var(--ws-line-strong)] px-3 text-[13px] text-[color:var(--ws-text)] hover:bg-[color:var(--ws-arc-soft)]';
  return (
    <section aria-label="Make" className="ws-table flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
      <Hammer className="h-7 w-7 text-[color:var(--ws-arc)]" aria-hidden />
      <h1 className="text-[20px] font-semibold text-[color:var(--ws-text)]">Open a build to make it</h1>
      <p className="max-w-md text-[14px] leading-relaxed text-[color:var(--ws-muted)]">Once Kay has built something, its files, cut list, steps, load test and quote are here.</p>
      <div className="flex flex-wrap justify-center gap-2"><button type="button" onClick={onWork} className={b}>Open my work</button><button type="button" onClick={onDuct} className={b}>Lay out sheet-metal duct</button></div>
    </section>
  );
}

/** "250 x 40 x 6 mm" from a part's stored size, or nothing when it has none. */
function sizeText(v: unknown): string {
  if (typeof v === 'string') return v;
  const n = v && typeof v === 'object' ? Object.values(v as Record<string, unknown>).filter((x): x is number => typeof x === 'number') : [];
  return n.length ? `${n.map((x) => Math.round(x * 10) / 10).join(' × ')} mm` : '';
}

function RunHistory({ c }: { c: WorkshopController }) {
  const [compare, setCompare] = useState<number[]>([]);
  if (!c.runs.length) return null;
  const picked = c.runs.filter((r) => compare.includes(r.n));
  return (
    <div data-testid="pg-run-history" className="border-t border-[color:var(--ws-line)] px-3 py-2">
      <div className="flex items-center justify-between gap-2">
        <span className="ws-label">Run history</span>
        {picked.length === 2 && <span className="ws-num min-w-0 text-[11px] text-[color:var(--ws-muted)]">#{picked[0].n} {picked[0].verdict}: {picked[0].detail} → #{picked[1].n} {picked[1].verdict}: {picked[1].detail}</span>}
      </div>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {c.runs.slice(-8).map((r) => (
          <button key={r.n} type="button" data-verdict={r.verdict} aria-pressed={compare.includes(r.n)} title={`${r.label} — ${r.detail}`}
            onClick={() => setCompare((cur) => cur.includes(r.n) ? cur.filter((x) => x !== r.n) : [...cur.slice(-1), r.n])}
            className="pg-run shrink-0 text-left text-[11px] text-[color:var(--ws-muted)]">
            <span className="ws-num text-[color:var(--ws-text)]">Run {String(r.n).padStart(3, '0')}</span>{' '}
            <b className={r.verdict === 'PASS' ? 'text-[color:var(--ws-go)]' : r.verdict === 'FAIL' ? 'text-[color:var(--ws-red)]' : 'text-[color:var(--ws-amber)]'}>{r.verdict.replace('_', ' ')}</b>
            <span className="block max-w-[11rem] truncate">{r.detail}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function Segmented({ label, value, options, onChange, className }: { label: string; value: string; options: Array<[string, string]>; onChange: (v: string) => void; className?: string }) {
  return (
    <div role="radiogroup" aria-label={label} className={cn('ws-glass flex items-center rounded-md p-0.5', className)}>
      {options.map(([v, l]) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => onChange(v)}
          className={cn('rounded px-2 py-0.5 text-[11px] tracking-wide transition-colors', value === v ? 'bg-[color:var(--ws-arc-soft)] text-[color:var(--ws-arc)]' : 'text-[color:var(--ws-muted)] hover:text-[color:var(--ws-text)]')}>
          {l}
        </button>
      ))}
    </div>
  );
}

function SaveStrip({ c }: { c: WorkshopController }) {
  const { busy, saveName, setSaveName, saveTouched, ws, persistModel, setSaveOpen, setBusy } = c;
  return (
    <form
      className="ws-glass absolute inset-x-0 top-10 z-20 flex flex-wrap items-center gap-2 px-3 py-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (busy || !saveName.trim()) return;
        setBusy(true);
        void persistModel(saveName).then((out) => { if (!('error' in out)) setSaveOpen(false); }).finally(() => setBusy(false));
      }}
    >
      <label className="flex min-w-0 flex-1 items-center gap-2 text-xs text-[color:var(--ws-muted)]">
        Model name
        <input aria-label="Model name" value={saveName} maxLength={80}
          onChange={(e) => { saveTouched.current = true; setSaveName(e.target.value.slice(0, 80)); }}
          className="min-w-0 flex-1 rounded-md border border-[color:var(--ws-line)] bg-black/40 px-2 py-1 text-sm text-[color:var(--ws-text)] focus:border-[color:var(--ws-line-strong)] focus:outline-none" />
      </label>
      <button type="submit" disabled={busy || !saveName.trim()} className="rounded-md bg-[color:var(--ws-arc)] px-2.5 py-1 text-xs font-semibold text-[color:var(--ws-void)] disabled:opacity-50">
        {busy ? 'Saving…' : ws.partId ? 'Save (update in place)' : 'Save'}
      </button>
      {ws.partId && (
        <button type="button" disabled={busy || !saveName.trim()}
          onClick={() => { setBusy(true); void persistModel(saveName, true).then((out) => { if (!('error' in out)) setSaveOpen(false); }).finally(() => setBusy(false)); }}
          className="rounded-md border border-[color:var(--ws-line-strong)] px-2.5 py-1 text-xs text-[color:var(--ws-text)] hover:bg-[color:var(--ws-arc-soft)] disabled:opacity-50">
          Save as copy
        </button>
      )}
      <button type="button" onClick={() => setSaveOpen(false)} className="px-1 text-xs text-[color:var(--ws-muted)] hover:text-[color:var(--ws-text)]">Cancel</button>
    </form>
  );
}

/**
 * What the build is doing right now, one line, from its real stages only:
 * no timer moves it. Planning → planned → checking (blueprint on the table)
 * → checked (each part coloured), then the report replaces it.
 */
function liveText(live: LiveBuildState, parts: number): string {
  const n = (k: number, one: string) => `${k} ${one}${k === 1 ? '' : 's'}`;
  let text: string;
  if (live.stage === 'planning') text = 'Kay is planning the parts…';
  else if (live.stage === 'planned') text = `Planned ${n(live.parts ?? 0, 'part')}${live.name ? ` for ${live.name}` : ''}. Opening the model…`;
  else if (live.stage === 'solid') text = 'Running the real solids through CalculiX…';
  else if (live.stage === 'repair') text = `Fixing ${n(live.issues ?? 0, 'problem')} the solvers found (try ${live.round ?? 1})…`;
  else if (live.stage === 'shape') text = `Checking ${n(parts, 'part')} with the solvers…`;
  else {
    const counts = { pass: 0, warn: 0, fail: 0, unchecked: 0 };
    for (const s of Object.values(live.partStatus || {})) counts[s] += 1;
    text = [`Checked: ${counts.pass} pass`, counts.warn ? `${counts.warn} warn` : '', counts.fail ? `${counts.fail} fail` : '', counts.unchecked ? `${counts.unchecked} not checked` : '']
      .filter(Boolean).join(' · ');
  }
  return text;
}

function LiveBuildStrip({ live, parts }: { live: LiveBuildState; parts: number }) {
  return (
    <p role="status" aria-live="polite" data-testid="live-build-strip" data-stage={live.stage}
      className="absolute left-1/2 top-12 z-20 max-w-[calc(100%-1.5rem)] -translate-x-1/2 truncate rounded-full border border-[color:var(--ws-line-strong)] bg-[color:var(--ws-glass-strong)] px-3 py-1 text-[12px] text-[color:var(--ws-text)] backdrop-blur">
      {liveText(live, parts)}
    </p>
  );
}
