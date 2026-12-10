'use client';

/**
 * SystemGuidePanel — Always-visible guidance sidebar panel.
 *
 * Shows:
 * - System health summary (DB, storage, job queue)
 * - Context-aware suggestions
 * - First-win progress
 * - Recent activity feed (inline)
 * - Quick actions
 */

import { useEffect, useState } from 'react';
import { OPEN_GUIDE_EVENT } from './guide-events';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api/client';
import {
  Lightbulb,
  CheckCircle,
  Circle,
  ChevronRight,
  Activity,
  AlertTriangle,
  Minimize2,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { Z_INDEX } from '@/lib/ui/z-index';
import { useUIStore } from '@/store/ui';

interface HealthData {
  ok: boolean;
  dbWritable: boolean;
  storageWritable: boolean;
  jobQueue: Record<string, number>;
  recentErrors: number;
  counts: Record<string, number>;
  uptime: number;
  authMode: string;
}

interface Suggestion {
  id: string;
  priority: number;
  title: string;
  description: string;
  action: string;
  icon: string;
}

interface FirstWinStep {
  id: string;
  label: string;
  completed: boolean;
}

interface FirstWinData {
  steps: FirstWinStep[];
  allDone: boolean;
  completedCount: number;
}

interface EventItem {
  id: string;
  type: string;
  summary: string;
  /** May be absent from older/partial event payloads — never crash the rail. */
  createdAt?: string | null;
  undoToken: string | null;
  scope: string;
  entityType: string | null;
}

function SystemGuidePanel() {
  // Default collapsed to a single bulb on the right edge — the full-height rail
  // (alongside the First-Win card) cluttered the lens. Expands on demand.
  const [collapsed, setCollapsed] = useState(true);
  // Sidebar rail is fixed z-50 (lg:w-16 collapsed / lg:w-64 expanded). The bulb
  // must sit in the main-content gutter so the rail avatar never steals its hit target.
  const sidebarCollapsed = useUIStore((s) => s.sidebarCollapsed);

  // Collapsed, the panel is one button and shows none of this: don't poll for it.
  const open = !collapsed;
  // Other surfaces (the Help menu on phones) can open the guide.
  useEffect(() => {
    const onOpen = () => setCollapsed(false);
    window.addEventListener(OPEN_GUIDE_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_GUIDE_EVENT, onOpen);
  }, []);
  const { data: health } = useQuery<HealthData>({
    queryKey: ['system-health'],
    queryFn: async () => (await api.get('/api/system/health')).data,
    refetchInterval: shellPoll(15_000, { authRequired: false }),
    retry: shellRetry,
    enabled: open,
  });

  const { data: suggestionsData } = useQuery<{ suggestions: Suggestion[] }>({
    queryKey: ['guidance-suggestions'],
    queryFn: async () => (await api.get('/api/guidance/suggestions')).data,
    refetchInterval: shellPoll(30_000),
    retry: shellRetry,
    enabled: open,
  });

  const { data: firstWin } = useQuery<FirstWinData>({
    queryKey: ['guidance-first-win'],
    queryFn: async () => (await api.get('/api/guidance/first-win')).data,
    refetchInterval: shellPoll(30_000),
    retry: shellRetry,
    enabled: open,
  });

  // One shared poll with the notification bell and the undo timeline (hooks/useRecentEvents).
  const { items: events } = useRecentEvents<EventItem>(8, { enabled: open });

  const suggestions = suggestionsData?.suggestions || [];
  const showFirstWin = firstWin && !firstWin.allDone;

  if (collapsed) {
    return (
      <button
        type="button"
        onClick={() => setCollapsed(false)}
        style={{ zIndex: Z_INDEX.GUIDE_PASSIVE }}
        data-testid="expand-guide"
        className={cn(
          // Not shown on phones: there the bulb floated over page content
          // (hub cards, lens text). The guide opens from the Help menu instead.
          'fixed bottom-6 p-2 rounded-lg bg-lattice-surface border border-lattice-border hover:bg-lattice-border/50 transition-colors max-md:hidden',
          // Mobile: sidebar is off-canvas. Desktop: clear collapsed (4rem) or expanded (16rem) rail + 1.5rem gap.
          sidebarCollapsed ? 'left-6 lg:left-20' : 'left-6 lg:left-[17.5rem]',
        )}
        title="Expand Guide"
      >
        <Lightbulb className="w-4 h-4 text-neon-blue" />
      </button>
    );
  }

  return (
    <div
      role="dialog"
      aria-label="Guide"
      style={{ zIndex: Z_INDEX.GUIDE_PASSIVE }}
      className="fixed top-16 right-0 w-72 h-[calc(100vh-4rem)] bg-lattice-surface border-l border-lattice-border overflow-y-auto"
      /* This expanded rail genuinely covers the top-right corner
         (components/conkay/widget/ConKayWidgetLayer.tsx's mount point).
         The marker below is how that widget's real occlusion check
         (useConkayOccluded, no polling — a MutationObserver on this exact
         attribute) tells a real cover-up from nothing happening. */
      data-conkay-occludes-top-right="true"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-lattice-border sticky top-0 bg-lattice-surface z-10">
        <span className="text-sm font-medium text-white flex items-center gap-1.5">
          <Lightbulb className="w-4 h-4 text-neon-blue" />
          Guide
        </span>
        <button
          onClick={() => setCollapsed(true)}
          className="text-gray-400 hover:text-white"
          aria-label="Collapse guide panel"
          data-overlay-close
        >
          <Minimize2 className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Health strip */}
      <div className="px-3 py-2 border-b border-lattice-border/50">
        <div className="flex items-center gap-2 text-xs">
          <HealthDot ok={health?.dbWritable} label="DB" />
          <HealthDot ok={health?.storageWritable} label="Storage" />
          <HealthDot ok={health?.ok} label="API" />
          {(health?.recentErrors || 0) > 0 && (
            <span className="ml-auto text-amber-400 flex items-center gap-0.5">
              <AlertTriangle className="w-3 h-3" />
              {health?.recentErrors}
            </span>
          )}
        </div>
        {health?.counts && (
          <div className="flex items-center gap-3 mt-1.5 text-xs text-gray-400">
            {Object.entries(health.counts).map(([k, v]) => (
              <span key={k}>
                {k}: {v}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* First-win wizard */}
      {showFirstWin && (
        <div className="px-3 py-2 border-b border-lattice-border/50">
          <div className="text-xs font-medium text-neon-green mb-1.5">
            Getting Started ({firstWin.completedCount}/{firstWin.steps.length})
          </div>
          <div className="space-y-1">
            {firstWin.steps.map((step) => (
              <div key={step.id} className="flex items-center gap-1.5 text-xs">
                {step.completed ? (
                  <CheckCircle className="w-3.5 h-3.5 text-neon-green" />
                ) : (
                  <Circle className="w-3.5 h-3.5 text-gray-600" />
                )}
                <span
                  className={cn(step.completed ? 'text-gray-400 line-through' : 'text-gray-300')}
                >
                  {step.label}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Suggestions */}
      {suggestions.length > 0 && (
        <div className="px-3 py-2 border-b border-lattice-border/50">
          <div className="text-xs font-medium text-gray-400 mb-1.5">Suggestions</div>
          <div className="space-y-1.5">
            {suggestions.slice(0, 3).map((s) => (
              <div
                key={s.id}
                className="flex items-start gap-2 p-1.5 rounded bg-neon-blue/5 border border-neon-blue/10 text-xs cursor-pointer hover:bg-neon-blue/10 transition-colors"
              >
                <ChevronRight className="w-3 h-3 text-neon-blue mt-0.5 flex-shrink-0" />
                <div>
                  <div className="text-white font-medium">{s.title}</div>
                  <div className="text-gray-400 mt-0.5">{s.description}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Activity feed */}
      <div className="px-3 py-2">
        <div className="text-xs font-medium text-gray-400 mb-1.5 flex items-center gap-1">
          <Activity className="w-3 h-3" />
          Recent Activity
        </div>
        {events.length === 0 ? (
          <p className="text-xs text-gray-400">No recent events</p>
        ) : (
          <div className="space-y-1">
            {events.map((evt) => (
              <div key={evt.id} className="text-xs p-1 rounded hover:bg-lattice-border/30">
                <div className="flex items-center gap-1">
                  <span className="font-mono text-gray-600">{formatTime(evt.createdAt)}</span>
                  {evt.undoToken && (
                    <span className="text-neon-blue text-[10px]" title="Undoable">
                      undo
                    </span>
                  )}
                </div>
                <div className="text-gray-400 truncate">{evt.summary || evt.type}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function HealthDot({ ok, label }: { ok?: boolean; label: string }) {
  return (
    <span className="flex items-center gap-0.5 text-xs">
      <span
        className={cn(
          'w-1.5 h-1.5 rounded-full',
          ok === true ? 'bg-neon-green' : ok === false ? 'bg-red-500' : 'bg-gray-600'
        )}
      />
      <span className="text-gray-400">{label}</span>
    </span>
  );
}

/** Honest clock label for activity rows; never throws on missing/bad timestamps. */
export function formatTime(iso: string | null | undefined): string {
  if (iso == null || typeof iso !== 'string' || iso.trim() === '') {
    return '—';
  }
  try {
    const normalized = iso.includes('T') ? iso : `${iso.replace(' ', 'T')}Z`;
    const d = new Date(normalized);
    if (Number.isNaN(d.getTime())) {
      return iso.length >= 16 ? iso.slice(11, 16) : '—';
    }
    return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  } catch {
    return iso.length >= 16 ? iso.slice(11, 16) : '—';
  }
}

import { withErrorBoundary } from '@/components/common/ErrorBoundary';
import { useRecentEvents } from '@/hooks/useRecentEvents';
import { shellPoll, shellRetry } from '@/lib/shell-poll';
const _WrappedSystemGuidePanel = withErrorBoundary(SystemGuidePanel);
export { _WrappedSystemGuidePanel as SystemGuidePanel };
