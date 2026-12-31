'use client';

/**
 * Agents — The Loom (approved look 2026-12-22 17:30 ET).
 * Thin shell preserving main's DepthBadge, identity, realtime
 * indicator/export/panel, SessionRail, CrossLens recents and the
 * New-agent FAB (N) — now focusing the loom's thread form.
 * Rooms live once inside Loom; old Fleet/Roster/Fork panels are
 * unmounted, records preserved, named in the loom footer/dossier.
 */
import { Plus } from 'lucide-react';
import { LensShell } from '@/components/lens/LensShell';
import { NorthStarFrame } from '@/components/lens/NorthStarFrame';
import { SessionRail } from '@/components/lens/SessionRail';
import { CrossLensRecentsPanel } from '@/components/lens/CrossLensRecentsPanel';
import { DepthBadge } from '@/components/lens/DepthBadge';
import { LiveIndicator } from '@/components/lens/LiveIndicator';
import { DTUExportButton } from '@/components/lens/DTUExportButton';
import { RealtimeDataPanel } from '@/components/lens/RealtimeDataPanel';
import { useLensNav } from '@/hooks/useLensNav';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useLensIdentity } from '@/hooks/useLensIdentity';
import { useRealtimeLens } from '@/hooks/useRealtimeLens';
import { Loom } from '@/components/agents/Loom';

function focusNewAgent() {
  const el = document.getElementById('loom-new-agent-name');
  if (el instanceof HTMLInputElement) { el.scrollIntoView({ block: 'center' }); el.focus(); }
}

export default function AgentsLensPage() {
  useLensNav('agents');
  useLensIdentity('agents');
  const { latestData: realtimeData, insights: realtimeInsights, isLive, lastUpdated } = useRealtimeLens('agents');
  useLensCommand(
    [{ id: 'agents-new', keys: 'n', description: 'New agent', category: 'actions' as const, action: focusNewAgent }],
    { lensId: 'agents' },
  );
  return (
    <LensShell lensId="agents" asMain={false}>
      <DepthBadge lensId="agents" size="sm" className="ml-2" />
      <NorthStarFrame
        lensId="agents"
        crumb="Agents"
        subtitle="Warp threads are allowed tools — the shuttle stops before every write"
      >
        <div className="mb-3 flex items-center justify-end gap-3">
          <LiveIndicator isLive={isLive} lastUpdated={lastUpdated} compact />
          <DTUExportButton domain="agents" data={realtimeData || {}} compact />
        </div>
        <Loom />
        {realtimeData && (
          <RealtimeDataPanel
            domain="agents"
            data={realtimeData}
            isLive={isLive}
            lastUpdated={lastUpdated}
            insights={realtimeInsights}
            compact
          />
        )}
        <SessionRail lensId="agents" hideWhenEmpty className="mt-4" />
        <CrossLensRecentsPanel lensId="agents" sinceDays={7} limit={6} hideWhenEmpty className="mt-3" />
        {/* Mobile (FIX-agents-007): sit above the phone bottom bar. */}
        <button
          type="button"
          onClick={focusNewAgent}
          title="New agent (N)"
          className="fixed bottom-[calc(4rem+env(safe-area-inset-bottom,0px))] right-4 z-30 inline-flex items-center gap-2 rounded-full bg-teal-400 px-6 py-3.5 text-[15px] font-medium text-black shadow-[0_8px_32px_rgba(45,212,191,0.25)] transition-colors hover:bg-teal-300 md:bottom-8 md:right-8"
        >
          <Plus className="h-4 w-4" />
          New agent
        </button>
      </NorthStarFrame>
    </LensShell>
  );
}
