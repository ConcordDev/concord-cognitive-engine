'use client';

/**
 * Workshop — ConKay as one app: Kay, and four places (Build, Test, Make, My
 * work). The design fills the screen. Beside it is one panel with two tabs:
 * what the solvers say about the design, and the conversation with Kay, whose
 * box is always at the bottom. On a phone the panel is a drawer under the
 * model, so nothing ever covers it. Test and Make keep the same model in view
 * and change only what the panel says about it.
 *
 * ConKay opens on Kay (owner, 2026-11-26: "Kay first"): the conversation fills
 * the screen (KayHome) and the design slides in when she builds something you
 * asked for, or when you open a place. While the conversation is the whole
 * screen no study is in view, so nothing typed is read as an edit of the
 * I-beam. /lenses/conkay, /conkay/demo, /conkay/designs[/id[/live]] and
 * /conkay/workbench all mount this component; deep links open their place.
 */

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { PanelRightClose, PanelRightOpen } from 'lucide-react';
import { cn } from '@/lib/utils';
import { DEMO_SIGNUP_HREF } from '@/lib/conkay/demo-api';
import { VoiceComposer } from '../workspace/VoiceComposer';
import { DesignBuilder } from '../designs/DesignBuilder';
import { DuctTakeoffPanel } from '../sheetmetal/DuctTakeoffPanel';
import { KayLog } from './KayLog';
import { KayHome } from './KayHome';
import { useWorkshopController, type WorkshopController } from './useWorkshopController';
import { PhoneSheet, useIsPhone } from './PhoneSheet';
import { BuildStage, NothingToMake, useBuildTable } from './BuildStage';
import { ChainEditor } from './ChainEditor';
import { Phase2Panel } from './Phase2Panel';
import { HoodDesign, HoodStudy } from './UnderTheHood';
import { MyWork } from './MyWork';
import { IdeaLinePanel } from './IdeaLinePanel';
import { SculptPanel } from './sculpt/SculptPanel';
import { PlacesBar } from './PlacesBar';
import { isView, placeOf, viewForStage, type WorkshopView } from './places';
import './workshop.css';
import { workshopFontVars } from './workshopFonts';
import { ConKayBarStrip } from './ConKayBarStrip';

export type { WorkshopView } from './places';

export interface WorkshopProps {
  guest?: boolean;
  initialView?: WorkshopView;
  designId?: string | null;
}

export function Workshop(props: WorkshopProps) {
  return (
    <Suspense fallback={null}>
      <WorkshopInner {...props} />
    </Suspense>
  );
}

type Stage = 'kay' | 'workshop';

function WorkshopInner({ guest = false, initialView, designId: initialDesign = null }: WorkshopProps) {
  const [view, setViewState] = useState<WorkshopView>(initialView ?? 'table');
  const [designId, setDesignId] = useState<string | null>(initialDesign);
  const [panelOpen, setPanelOpen] = useState(true);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetTab, setSheetTab] = useState('main');
  const [stage, setStage] = useState<Stage>(initialView || initialDesign ? 'workshop' : 'kay');
  const stageRef = useRef<Stage>(stage);
  stageRef.current = stage;
  const viewRef = useRef<WorkshopView>(view);
  viewRef.current = view;
  const [draft, setDraft] = useState<{ id: number; text: string } | null>(null);
  // Set when the person sends something; a build that follows is brought into view.
  const asked = useRef(false);
  const phone = useIsPhone();

  // A newly designed object opens through go(), so the URL follows
  // (?design=<id>) and a reload lands on it.
  const goRef = useRef<(v: WorkshopView, d: string | null) => void>(() => {});
  const c = useWorkshopController({
    guest,
    onDesigned: (id) => goRef.current('table', id),
    // Only the design in view can be edited by typing: not one behind the chain editor or My work.
    studyActive: () => stageRef.current === 'workshop' && viewRef.current === 'table',
  });
  const { router, pathname, params, panelTab, setPanelTab } = c;

  // The view and the open design live in the URL, so a reload or a shared link
  // lands on the same place (?view=wall, ?design=<id>).
  useEffect(() => {
    const qv = params.get('view');
    const qd = params.get('design');
    // ?stage=test (or build, make, work) opens that place, like ?view= does.
    const qs = viewForStage(params.get('stage'));
    if (isView(qv)) setViewState(qv);
    else if (qs) setViewState(qs);
    if (qd) setDesignId(qd);
    const qb = params.get('build');
    if (qb) void c.openBuild(qb);
    if (qv || qd || qb || qs) setStage('workshop');
    // Read once on mount; afterwards the state drives the URL.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const syncUrl = useCallback((v: WorkshopView, d: string | null, st: Stage = 'workshop', build?: string) => {
    const q = new URLSearchParams(params.toString());
    if (v === 'table') q.delete('view'); else q.set('view', v);
    if (d) q.set('design', d); else q.delete('design');
    if (build) q.set('build', build);
    if (st === 'workshop' && v === 'table' && !d) q.set('stage', 'workshop'); else q.delete('stage');
    const s = q.toString();
    router.replace(s ? `${pathname}?${s}` : pathname);
  }, [params, pathname, router]);
  const go = useCallback((v: WorkshopView, d: string | null = designId, build?: string) => {
    setStage('workshop'); setViewState(v); setDesignId(d); syncUrl(v, d, 'workshop', build);
  }, [designId, syncUrl]);
  goRef.current = go;
  const toKay = useCallback(() => {
    asked.current = false;
    setStage('kay'); setViewState('table'); setDesignId(null); syncUrl('table', null, 'kay');
  }, [syncUrl]);

  // Kay started or finished something you asked for (a build, a design, a 3D
  // model, a solve): bring it into view, from the conversation or any place.
  // Only something new counts, so going back to the conversation stays there.
  const solving = c.status === 'solving';
  const seen = useRef({ design: c.design, mesh: c.viewMesh, build: c.build, live: c.liveBuild, solving });
  useEffect(() => {
    const was = seen.current;
    seen.current = { design: c.design, mesh: c.viewMesh, build: c.build, live: c.liveBuild, solving };
    const isNew = (c.design && c.design !== was.design) || (c.viewMesh && c.viewMesh !== was.mesh) || (c.build && c.build !== was.build) || (c.liveBuild && !was.live) || (solving && !was.solving);
    if (!asked.current || !isNew) return;
    if (c.build || c.design || c.viewMesh) asked.current = false;
    setSheetOpen(false);
    if (stage === 'kay' || view !== 'table') go('table', null);
  }, [c.design, c.viewMesh, c.build, c.liveBuild, solving, stage, view, go]);

  const place = placeOf(view);
  const t = useBuildTable(c, place.id, phone, () => go('hood'));
  // Test and Make act on the build in view; without one they have their own page.
  const onStage = !designId && (view === 'table' || (Boolean(t.report) && (view === 'hood' || view === 'make')));
  // An opened design brings its own Kay panel (that design's session), and From scratch has its own box to ask in.
  const ownPanel = view === 'sculpt' || (Boolean(designId) && (view === 'table' || view === 'make'));
  const tab = onStage ? panelTab : 'kay';

  const openView = useCallback((v: WorkshopView) => {
    // Menu clicks land on the place itself, with its panel in view.
    setPanelTab('design');
    if (v === 'hood' || v === 'make') { setSheetTab('main'); setSheetOpen(Boolean(t.report)); }
    go(v);
  }, [go, setPanelTab, t.report]);
  const send = useCallback((text: string) => {
    asked.current = true; setDraft(null);
    if (stageRef.current === 'workshop') { setPanelTab('kay'); if (phone) setSheetOpen(true); }
    void c.send(text);
  }, [c, phone, setPanelTab]);

  const kayHint = <p className="px-1 text-[13px] leading-relaxed text-[color:var(--ws-muted)]">Ask Kay about anything here, or tell her what to build. A new build opens in Build as soon as she starts on it.</p>;
  const composer = (
    <VoiceComposer variant="workshop" busy={false} onSend={send} speakText={c.speak} lastLine={!phone && !panelOpen ? lastKayLine(c) : null}
      placeholder={c.busy || solving ? 'Kay is working — send anyway and it queues, visibly, in order' : c.build ? 'Ask Kay to change it' : 'Ask Kay, or tell her what to build'}
      hint={c.queue.length ? `${c.queue.length} queued — runs next, in order.` : 'Type, or tap the ring and talk.'} />
  );

  return (
    <div className={cn('workshop flex h-full min-h-0 flex-col', workshopFontVars)} data-lens-theme="conkay">
      {guest && (
        <div className="flex flex-wrap items-center justify-center gap-3 border-b border-[color:var(--ws-line)] px-4 py-2 text-[13px] text-[color:var(--ws-muted)]">
          <span>You&rsquo;re in the workshop as a guest — solve and sweep freely. Nothing is saved.</span>
          <Link href={DEMO_SIGNUP_HREF} className="rounded-full bg-[color:var(--ws-arc)] px-3 py-1 text-[12px] font-semibold text-[color:var(--ws-void)]">Sign up free</Link>
        </div>
      )}
      <PlacesBar slim={phone && sheetOpen} view={stage === 'kay' ? null : view} onKay={toKay} onView={openView} />

      {stage === 'kay' ? (
        <KayHome c={c} onSend={send} draft={draft} onDraft={(text) => setDraft({ id: Date.now(), text })} />
      ) : (<>
        {/* The drawing title block in the shell's lens bar (concept B). */}
        {view !== 'sculpt' && <ConKayBarStrip c={c} />}
        <div className="flex min-h-0 flex-1 max-md:flex-col">
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            {onStage && <BuildStage c={c} t={t} phone={phone} tight={phone && sheetOpen} onPickPart={() => { setPanelTab('design'); setPanelOpen(true); setSheetTab('main'); setSheetOpen(true); }} onDimFocus={() => { setPanelTab('design'); setPanelOpen(true); setSheetTab('parameters'); setSheetOpen(true); }} />}
            {ownPanel && view !== 'sculpt' && <DesignOnTable id={designId!} onBack={() => go('wall', null)} />}
            {view === 'hood' && !onStage && (designId ? <HoodDesign id={designId} onBack={() => go('table')} /> : <HoodStudy c={c} onTable={() => go('table', null)} />)}
            {view === 'make' && !onStage && !ownPanel && <NothingToMake onWork={() => go('wall')} onDuct={() => go('duct')} />}
            {view === 'wall' && <MyWork c={c} designId={designId} onTable={() => go('table', null)} onOpenDesign={(id) => go('table', id)} onOpenBuild={(id) => { setPanelTab('design'); void c.openBuild(id); go('table', null, id); }} />}
            {view === 'sculpt' && <SculptPanel guest={guest} />}
            {view === 'idea' && <IdeaLinePanel guest={guest} />}
            {view === 'duct' && <DuctTakeoffPanel guest={guest} />}
            {view === 'chain' && <ChainEditor guest={guest} />}
            {view === 'phase2' && <Phase2Panel guest={guest} />}
            {!phone && !panelOpen && !ownPanel && <div className="px-3 pb-3 pt-2">{composer}</div>}
          </div>

          {!phone && !ownPanel && panelOpen && (
            <aside aria-label="Design and Kay" className="flex w-[320px] shrink-0 flex-col border-l border-[color:var(--ws-line)] bg-[color:var(--ws-glass)] lg:w-[360px] xl:w-[400px]">
              <div className="flex items-center border-b border-[color:var(--ws-line)] pr-1.5">
                <div role="tablist" aria-label="Panel" className="flex flex-1">
                  {onStage && <PanelTab on={tab === 'design'} onClick={() => setPanelTab('design')}>{t.label}</PanelTab>}
                  <PanelTab on={tab === 'kay'} onClick={() => setPanelTab('kay')}>Kay{c.busy && <span className="ml-1.5 inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-[color:var(--ws-arc)] align-middle" role="status" aria-label="Kay is working" />}</PanelTab>
                </div>
                <button type="button" onClick={() => setPanelOpen(false)} aria-label="Hide the panel" title="Hide the panel" className="rounded-md p-2 text-[color:var(--ws-muted)] hover:text-[color:var(--ws-text)]"><PanelRightClose className="h-4 w-4" aria-hidden /></button>
              </div>
              {onStage && <div role="tabpanel" aria-label={t.label} className={cn('min-h-0 flex-1 overflow-y-auto', tab !== 'design' && 'hidden')}>{t.panel}</div>}
              <div role="tabpanel" aria-label="Kay" className={cn('min-h-0 flex-1', tab === 'kay' ? 'flex flex-col' : 'hidden')}><KayLog c={c} variant="panel" empty={onStage ? undefined : kayHint} /></div>
              <div className="border-t border-[color:var(--ws-line)] p-2">{composer}</div>
            </aside>
          )}
          {!phone && !ownPanel && !panelOpen && (
            <button type="button" onClick={() => setPanelOpen(true)} aria-label="Show the panel" title="Show the panel" className="w-9 shrink-0 border-l border-[color:var(--ws-line)] text-[color:var(--ws-muted)] hover:text-[color:var(--ws-arc)]"><PanelRightOpen className="mx-auto h-4 w-4" aria-hidden /></button>
          )}

          {phone && !ownPanel && (
            <>
              <PhoneSheet
                summary={onStage ? t.summary.text : c.busy ? 'Kay is working…' : 'Kay'} tone={onStage ? t.summary.tone : undefined}
                tabs={[...(onStage ? t.tabs : []), { id: 'kay', label: 'Kay', content: <KayLog c={c} variant="panel" empty={onStage ? undefined : kayHint} /> }]}
                tab={tab === 'kay' ? 'kay' : sheetTab} onTab={(id) => { if (id === 'kay') setPanelTab('kay'); else { setPanelTab('design'); setSheetTab(id); } }}
                open={sheetOpen} onOpen={setSheetOpen} />
              <div className="px-2 pb-2 pt-1">{composer}</div>
            </>
          )}
        </div>
      </>)}
    </div>
  );
}

function PanelTab({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" role="tab" aria-selected={on} onClick={onClick}
      className={cn('min-h-[40px] border-b-2 px-4 text-[13px] font-medium', on ? 'border-[color:var(--ws-arc)] text-[color:var(--ws-text)]' : 'border-transparent text-[color:var(--ws-muted)] hover:text-[color:var(--ws-text)]')}>{children}</button>
  );
}

function lastKayLine(c: WorkshopController): string | null {
  for (let i = c.messages.length - 1; i >= 0; i--) {
    const m = c.messages[i];
    if (m.role === 'assistant' && m.text && !m.pending) return m.text.length > 180 ? `${m.text.slice(0, 177)}…` : m.text;
  }
  return null;
}

function DesignOnTable({ id, onBack }: { id: string; onBack: () => void }) {
  return (
    <section aria-label="Design in Build" className="ws-table min-h-0 flex-1 overflow-y-auto p-3 sm:p-4">
      <DesignBuilder id={id} embedded onBack={onBack} />
    </section>
  );
}

export default Workshop;
