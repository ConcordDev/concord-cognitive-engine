'use client';

/**
 * ChambersShell — the Chambers (Legal folds in Law) lens shell.
 *
 * Six rooms on a silk-black rail (vertical on desktop, a horizontal strip
 * below lg), paper body, pink the only warm colour, Crimson Pro titles.
 * Identity: components/legal/chambers/chambers.css + chambersFonts.ts,
 * approved by Ramaj first-hand 2026-12-10 23:34 ET.
 *
 * Deep-linking: /lenses/law redirects here with ?room=contracts; the
 * shell reads ?room= once on mount (window.location.search — no
 * Suspense boundary needed).
 *
 * The not-legal-advice notice and the compliance strip stay: the
 * LegalActionPanel (deadlines / renewals / conflicts / audit) is the
 * surface that owns requirements, so complianceAudit stays with it.
 * Only ShellPreview was dead chrome and it is gone; the Court Wire,
 * the DTU feed and the Ask button are live and stay, roomed in Research.
 */
import { useState } from 'react';
import { MessageSquare, AlertTriangle } from 'lucide-react';
import { LensShell } from '@/components/lens/LensShell';
import { MobileTabBar } from '@/components/mobile/MobileTabBar';
import { CrossLensRecentsPanel } from '@/components/lens/CrossLensRecentsPanel';
import { DepthBadge } from '@/components/lens/DepthBadge';
import LensAgentFab from '@/components/lens/LensAgentFab';
import { LiveIndicator } from '@/components/lens/LiveIndicator';
import { LegalActionPanel } from '@/components/legal/LegalActionPanel';
import { PipingProvider } from '@/components/panel-polish';
import { useLensNav } from '@/hooks/useLensNav';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useRealtimeLens } from '@/hooks/useRealtimeLens';
import { cn } from '@/lib/utils';
import './chambers.css';
import { chambersFontVars } from './chambersFonts';
import { CHAMBERS_ROOMS, isChambersRoomId, type ChambersRoomId } from './chambersRooms';
import { MattersRoom } from './rooms/MattersRoom';
import { TimeTrustRoom } from './rooms/TimeTrustRoom';
import { ContractsRoom } from './rooms/ContractsRoom';
import { ResearchRoom } from './rooms/ResearchRoom';
import { DocketRoom } from './rooms/DocketRoom';
import { IntakeConflictsRoom } from './rooms/IntakeConflictsRoom';

export function ChambersShell() {
  useLensNav('legal');
  const { latestData: realtimeData, isLive, lastUpdated, insights } = useRealtimeLens('legal');
  // Deep-link (?room=contracts from the /lenses/law redirect, or any
  // ?room= link): read once, lazily, at first render — no effect, no
  // setState-in-effect. Server render has no window: default Matters.
  const [room, setRoom] = useState<ChambersRoomId>(() => {
    try {
      if (typeof window === 'undefined') return 'matters';
      const param = new URLSearchParams(window.location.search).get('room');
      return isChambersRoomId(param) ? param : 'matters';
    } catch {
      return 'matters';
    }
  });

  useLensCommand(
    CHAMBERS_ROOMS.map((r, i) => ({
      id: `room-${r.id}`,
      keys: String(i + 1),
      description: `Go to ${r.label}`,
      category: 'navigation' as const,
      action: () => setRoom(r.id),
    })),
    { lensId: 'legal' },
  );

  return (
    <LensShell lensId="legal" asMain={false} disableAgentFab={true}>
      <div data-lens-theme="legal" className={cn('lk-chambers relative min-h-full px-4 pb-28 pt-6 sm:px-8', chambersFontVars)}>
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="ch-title mt-1 text-[2.25rem] leading-tight sm:text-5xl">Chambers</h1>
            <p className="mt-1 text-[13px] leading-relaxed text-[var(--ch-foolscap-text)]">
              Run a legal practice end to end: matters, time and trust money, contracts and research, in one set of chambers.
              Law&apos;s contract depth lives here now, in the Contracts room.
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-3 pt-2">
            <LiveIndicator isLive={isLive} lastUpdated={lastUpdated} />
            <DepthBadge lensId="legal" size="sm" />
          </div>
        </div>

        <div className="mt-4 flex items-start gap-3 rounded-2xl border border-amber-500/25 bg-amber-500/[0.06] px-4 py-3">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
          <p className="text-[13px] leading-relaxed text-amber-200/90">
            This tool assists with legal organization and practice management. It does not
            constitute legal advice. Always consult qualified legal counsel for legal decisions.
          </p>
        </div>

        <div className="mt-5 flex flex-col gap-5 lg:flex-row">
          {/* Room rail — silk black; vertical on desktop, a strip below lg. */}
          <nav
            aria-label="Chambers rooms"
            className="flex shrink-0 gap-1 overflow-x-auto rounded-2xl bg-[var(--ch-rail)] p-1.5 lg:sticky lg:top-4 lg:w-56 lg:flex-col lg:overflow-visible"
          >
            {CHAMBERS_ROOMS.map((r) => {
              const on = room === r.id;
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setRoom(r.id)}
                  title={r.hint}
                  aria-current={on ? 'page' : undefined}
                  className={cn(
                    'inline-flex items-center gap-2 whitespace-nowrap rounded-xl px-3.5 py-2.5 text-left text-[14px] transition-colors lg:w-full',
                    on ? 'bg-[var(--ch-ribbon)] font-semibold text-[var(--ch-silk)]' : 'text-[var(--ch-rail-text-muted)] hover:text-[var(--ch-rail-text)]',
                  )}
                >
                  <r.icon className={cn('h-4 w-4 shrink-0', on ? 'text-[var(--ch-silk)]' : 'text-[var(--ch-rail-active)]')} />
                  {r.label}
                </button>
              );
            })}
          </nav>

          {/* Room content */}
          <div className="min-w-0 flex-1">
            {room === 'matters' && <MattersRoom onNavigate={setRoom} />}
            {room === 'time' && <TimeTrustRoom />}
            {room === 'contracts' && <ContractsRoom />}
            {room === 'research' && (
              <ResearchRoom realtime={{ latestData: realtimeData as Record<string, unknown> | null, isLive, lastUpdated, insights }} />
            )}
            {room === 'docket' && <DocketRoom />}
            {room === 'intake' && <IntakeConflictsRoom />}
          </div>
        </div>

        {/* Compliance strip: deadlines / renewals / conflicts / audit + mint/DM/publish/agent.
            complianceAudit stays with the surface that owns requirements — this strip. */}
        <div className="mt-6">
          <PipingProvider>
            <LegalActionPanel />
          </PipingProvider>
        </div>

        <CrossLensRecentsPanel lensId="legal" sinceDays={7} limit={6} hideWhenEmpty />

        {room !== 'research' && (
          <button
            type="button"
            onClick={() => setRoom('research')}
            title="Ask a legal research question"
            className="fixed bottom-[calc(4rem+env(safe-area-inset-bottom,0px))] right-4 z-30 inline-flex max-w-[calc(100vw-2rem)] items-center gap-2 rounded-full bg-[var(--ch-ribbon)] px-6 py-3.5 text-[15px] font-medium text-[var(--ch-silk)] shadow-[0_8px_32px_rgba(212,106,134,0.25)] transition-colors hover:opacity-90 sm:right-8 lg:bottom-8"
          >
            <MessageSquare className="h-4 w-4" />
            Ask a question
          </button>
        )}
      </div>

      <LensAgentFab
        lensId="legal"
        lensPrompt="You're inside Concord's Chambers lens — matters, documents, contracts, compliance, trust accounting. Prefer expert_mode for cited legal research, run_lens_action for legal.* and law.* actions, create_dtu to save analysis."
      />

      {/* Mobile thumb-reachable tab bar — mirrors the room rail. */}
      <MobileTabBar
        tabs={CHAMBERS_ROOMS.map((r) => ({ id: r.id, label: r.label, icon: r.icon }))}
        active={room}
        onSelect={(id) => setRoom(id as ChambersRoomId)}
      />
    </LensShell>
  );
}
