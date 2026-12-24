'use client';

/**
 * Schema lens: north-star look (serif title, pill tabs, teal CTA) with every
 * tool one click away: canvas, registry, visual editor, sample data,
 * migrations, diff, evolution, conformance, ER diagram, import and GitHub tooling.
 */

import { useState } from 'react';
import { Plus, LayoutGrid, Wrench } from 'lucide-react';
import { LensShell } from '@/components/lens/LensShell';
import { CrossLensRecentsPanel } from '@/components/lens/CrossLensRecentsPanel';
import { DepthBadge } from '@/components/lens/DepthBadge';
import { LiveIndicator } from '@/components/lens/LiveIndicator';
import { DTUExportButton } from '@/components/lens/DTUExportButton';
import { RealtimeDataPanel } from '@/components/lens/RealtimeDataPanel';
import { useRealtimeLens } from '@/hooks/useRealtimeLens';
import { useLensNav } from '@/hooks/useLensNav';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useLensIdentity } from '@/hooks/useLensIdentity';
import { cn } from '@/lib/utils';
import { useEdgeFade } from '@/hooks/useEdgeFade';
import { SchemaRepos } from '@/components/schema/SchemaRepos';
import { SchemaWorkbench, SCHEMA_TOOL_TABS, type SchemaTab } from '@/components/schema/SchemaWorkbench';

type View = SchemaTab | 'tooling';

const NAV: { id: View; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'canvas', label: 'Canvas', icon: LayoutGrid },
  ...SCHEMA_TOOL_TABS.map((t) => ({ id: t.id as View, label: t.label, icon: t.icon })),
  { id: 'tooling', label: 'Tooling', icon: Wrench },
];

export default function SchemaLensPage() {
  useLensNav('schema');
  useLensIdentity('schema');
  const { latestData: realtimeData, isLive, lastUpdated, insights } = useRealtimeLens('schema');
  const [view, setView] = useState<View>('canvas');
  const [newSignal, setNewSignal] = useState(0);

  const newSchema = () => setNewSignal((n) => n + 1);

  useLensCommand(
    [
      { id: 'schema-new', keys: 'n', description: 'New schema', category: 'actions', action: () => { setView('canvas'); newSchema(); } },
      ...NAV.slice(0, 9).map((n, i) => ({
        id: `schema-view-${n.id}`,
        keys: String(i + 1),
        description: n.label,
        category: 'navigation' as const,
        action: () => setView(n.id),
      })),
    ],
    { lensId: 'schema' },
  );

  const onCanvas = view === 'canvas';

  // FIX-schema-009: this strip is the page's own (hand-rolled, not
  // NorthStarFrame's), and at 390px it scrolls sideways with no cue —
  // Visual Editor and beyond sit off-screen invisibly. The fleet's
  // edge fade (useEdgeFade, the inference-007 form) is the cue: the
  // right edge fades while more strip remains, and the fade lifts
  // at the end of the scroll.
  const { ref: toolsNavRef, style: toolsNavStyle } = useEdgeFade<HTMLElement>();

  return (
    <LensShell lensId="schema" asMain={false}>

      <DepthBadge lensId="schema" size="sm" className="ml-2" />
      <div data-lens-theme="schema" className="relative min-h-full px-8 pb-28 pt-6">
        {/* FIX-schema-013: in-page skip affordance — the lens tabs sit
            behind the shell chrome and header row, so this link (first
            focusable in the page, revealed on focus) moves focus
            straight to the Schema tools tab strip. */}
        <a
          href="#schema-tools"
          onClick={(e) => {
            e.preventDefault();
            document.getElementById('schema-tools')?.focus();
          }}
          className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-full focus:bg-teal-400 focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-black"
        >
          Skip to schema tools
        </a>
        <div className="flex items-start justify-between gap-4 max-sm:flex-wrap max-sm:gap-y-0 max-sm:pb-3">
          <div className="min-w-0">
            <h1 className="mb-5 mt-1 font-vault text-[2.25rem] leading-tight text-zinc-100 sm:text-5xl">Schema</h1>
          </div>
          <div className="flex shrink-0 items-center gap-3 pt-2">
            <LiveIndicator isLive={isLive} lastUpdated={lastUpdated} compact />
            <DTUExportButton domain="schema" data={{}} compact />
          </div>
        </div>

        <nav id="schema-tools" ref={toolsNavRef} style={toolsNavStyle} tabIndex={-1} className="mb-6 flex max-w-full items-center gap-1 overflow-x-auto rounded-full border border-white/10 bg-white/[0.03] p-1 sm:inline-flex focus:outline-none" aria-label="Schema tools">
          {NAV.map((n, i) => {
            const Icon = n.icon;
            const on = view === n.id;
            return (
              <button
                key={n.id}
                type="button"
                onClick={() => setView(n.id)}
                aria-current={on ? 'page' : undefined}
                className={cn(
                  'inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-full px-3.5 py-1.5 text-[14px] transition-colors',
                  on ? 'bg-white/10 text-zinc-50' : 'text-zinc-500 hover:text-zinc-200',
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                {n.label}
                {i < 9 && <kbd aria-hidden="true" className="hidden rounded border border-white/10 bg-white/5 px-1 py-0.5 font-mono text-[10px] text-white/30 xl:inline-block">{i + 1}</kbd>}
              </button>
            );
          })}
        </nav>

        {view === 'tooling' ? (
          <SchemaRepos />
        ) : (
          <SchemaWorkbench
            bare
            tab={view}
            onTabChange={(t) => setView(t)}
            newSignal={newSignal}
          />
        )}

        <RealtimeDataPanel domain="schema" data={realtimeData} isLive={isLive} lastUpdated={lastUpdated} insights={insights} compact />

        <CrossLensRecentsPanel lensId="schema" sinceDays={7} limit={6} hideWhenEmpty className="mt-8" />

        {onCanvas && (
          <button
            type="button"
            onClick={newSchema}
            title="New schema (N)"
            className="fixed bottom-8 right-8 z-30 inline-flex items-center gap-2 rounded-full bg-teal-400 px-6 py-3.5 text-[15px] font-medium text-black shadow-[0_8px_32px_rgba(45,212,191,0.25)] transition-colors hover:bg-teal-300"
          >
            <Plus className="h-4 w-4" />
            New schema
          </button>
        )}
      </div>
    </LensShell>
  );
}
