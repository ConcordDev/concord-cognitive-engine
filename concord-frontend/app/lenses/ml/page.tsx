'use client';

import { useLensNav } from '@/hooks/useLensNav';
import { useLensCommand } from '@/hooks/useLensCommand';
import { LensShell } from '@/components/lens/LensShell';
import { CrossLensRecentsPanel } from '@/components/lens/CrossLensRecentsPanel';
import { DepthBadge } from '@/components/lens/DepthBadge';
import { ArxivPanel } from '@/components/research/ArxivPanel';
import { MlRepos } from '@/components/ml/MlRepos';
import { MlActionPanel } from '@/components/ml/MlActionPanel';
import { ModelHubPanel } from '@/components/ml/ModelHubPanel';
import { InferencePlayground } from '@/components/ml/InferencePlayground';
import { ExperimentTracker } from '@/components/ml/ExperimentTracker';
import { DatasetHubPanel } from '@/components/ml/DatasetHubPanel';
import { ModelComparePanel } from '@/components/ml/ModelComparePanel';
import { AutoMLPanel } from '@/components/ml/AutoMLPanel';
import { DeploymentsPanel } from '@/components/ml/DeploymentsPanel';
import { SpacesPanel } from '@/components/ml/SpacesPanel';
import { PipingProvider } from '@/components/panel-polish';
import { useState, useEffect } from 'react';
import {
  Brain, TestTube, Beaker, Database, Trophy, Wand2, Rocket, Sparkles,
  BookOpen, SlidersHorizontal, GitBranch,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useUIStore } from '@/store/ui';
import { useRealtimeLens } from '@/hooks/useRealtimeLens';
import { LiveIndicator } from '@/components/lens/LiveIndicator';
import { DTUExportButton } from '@/components/lens/DTUExportButton';
import { RealtimeDataPanel } from '@/components/lens/RealtimeDataPanel';

type Tab =
  | 'hub' | 'playground' | 'experiments' | 'datasets'
  | 'compare' | 'automl' | 'deployments' | 'spaces' | 'bench' | 'arxiv' | 'repos';

const TABS: { id: Tab; label: string; Icon: typeof Brain; key: string; }[] = [
  { id: 'hub', label: 'Model Hub', Icon: Brain, key: 'm' },
  { id: 'playground', label: 'Playground', Icon: TestTube, key: 'l' },
  { id: 'experiments', label: 'Experiments', Icon: Beaker, key: 'e' },
  { id: 'datasets', label: 'Datasets', Icon: Database, key: 'd' },
  { id: 'compare', label: 'Compare', Icon: Trophy, key: 'c' },
  { id: 'automl', label: 'AutoML', Icon: Wand2, key: 'a' },
  { id: 'deployments', label: 'Deployments', Icon: Rocket, key: 'p' },
  { id: 'spaces', label: 'Spaces', Icon: Sparkles, key: 's' },
  { id: 'bench', label: 'Analysis bench', Icon: SlidersHorizontal, key: 'b' },
  { id: 'arxiv', label: 'arXiv', Icon: BookOpen, key: 'x' },
  { id: 'repos', label: 'Repos', Icon: GitBranch, key: 'g' },
];

export default function MLLensPage() {
  useLensNav('ml');
  const { latestData: realtimeData, insights: realtimeInsights, isLive, lastUpdated } = useRealtimeLens('ml');

  // Tab state lives in the URL (?tab=datasets) so a reload lands back
  // on the same tab instead of resetting to Model Hub (FIX-ml-010).
  // Read once at first render; written back with history.replaceState —
  // the AssemblyViewer's pattern — so other params survive and no
  // navigation or remount is triggered.
  const [tab, setTab] = useState<Tab>(() => {
    if (typeof window === 'undefined') return 'hub';
    const t = new URLSearchParams(window.location.search).get('tab');
    return TABS.some((x) => x.id === t) ? (t as Tab) : 'hub';
  });

  useEffect(() => {
    const url = new URL(window.location.href);
    if (tab === 'hub') url.searchParams.delete('tab');
    else url.searchParams.set('tab', tab);
    window.history.replaceState(window.history.state, '', url.toString());
  }, [tab]);

  const [playgroundModel, setPlaygroundModel] = useState('');

  useLensCommand(
    [
      ...TABS.map((t) => ({
        id: `tab-${t.id}`, keys: t.key, description: t.label,
        category: 'navigation' as const, action: () => setTab(t.id),
      })),
      { id: 'run-model', keys: 'n', description: 'Run a model', category: 'actions' as const, action: () => setTab('playground') },
    ],
    { lensId: 'ml' },
  );

  // Selecting a model anywhere routes it into the inference playground.
  const useInPlayground = (modelId: string) => {
    setPlaygroundModel(modelId);
    setTab('playground');
    useUIStore.getState().addToast({ type: 'info', message: `Loaded ${modelId} into playground` });
  };

  return (
    <LensShell lensId="ml" asMain={false}>

      <DepthBadge lensId="ml" size="sm" className="ml-2" />
      <div data-lens-theme="ml" className="relative min-h-full px-8 pb-28 pt-6">
        <div className="flex items-start justify-between gap-4 max-sm:flex-wrap max-sm:gap-y-0 max-sm:pb-3">
          <div className="min-w-0">
            <h1 className="mb-5 mt-1 font-vault text-[2.25rem] leading-tight text-zinc-100 sm:text-5xl">ML</h1>
          </div>
          <div className="flex shrink-0 items-center gap-3 pt-2">
            {/* F19: the indicator paints only from the SETTLED state —
                before the first realtime event it shows a neutral
                connecting state, never a transient "OFF" that flips to
                LIVE on every load. */}
            {isLive || lastUpdated ? (
              <LiveIndicator isLive={isLive} lastUpdated={lastUpdated} compact />
            ) : (
              <span className="inline-flex items-center gap-1 text-xs text-zinc-500">
                <span className="w-2 h-2 rounded-full bg-zinc-600" /> connecting…
              </span>
            )}
            <DTUExportButton domain="ml" data={realtimeData || {}} compact />
          </div>
        </div>

        {/* FIX-ml-009 (a)+(b): the strip scrolled but gave no cue that
            it could — the edge tab sat clipped mid-label — and the tab
            buttons measured 33px high, under the 44px tap standard.
            The wrapper's right-edge fade is the scroll affordance
            (small screens only; the strip fits whole on desktop), and
            the buttons carry a 44px minimum height on phones. */}
        <div className="relative mb-6 max-w-full">
          <nav className="inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-full border border-white/10 bg-white/[0.03] p-1" aria-label="ML views">
          {TABS.map((t) => {
            const on = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                aria-current={on ? 'page' : undefined}
                title={`${t.label} (${t.key})`}
                className={cn(
                  'inline-flex min-h-11 items-center gap-2 whitespace-nowrap rounded-full px-4 py-1.5 text-[14px] transition-colors sm:min-h-0',
                  on ? 'bg-white/10 text-zinc-50' : 'text-zinc-500 hover:text-zinc-200',
                )}
              >
                <t.Icon className="h-3.5 w-3.5" />
                {t.label}
                <kbd aria-hidden="true" className="hidden rounded border border-white/10 bg-white/5 px-1 py-0.5 font-mono text-[10px] text-white/30 sm:inline-block">{t.key}</kbd>
              </button>
            );
          })}
          </nav>
          <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 w-10 rounded-r-full bg-gradient-to-l from-[#14141c] to-transparent sm:hidden" />
        </div>

        {/* Tab content — every panel wired to real backend macros */}
        {tab === 'hub' && <ModelHubPanel onUseInPlayground={useInPlayground} />}
        {/* F5: the Playground stays MOUNTED across tab switches (hidden,
            not unmounted) — its model/input/result are working state,
            and unmounting wiped them on every sub-tab switch. */}
        <div className={tab === 'playground' ? undefined : 'hidden'}>
          <InferencePlayground initialModel={playgroundModel} />
        </div>
        {tab === 'experiments' && <ExperimentTracker />}
        {tab === 'datasets' && <DatasetHubPanel />}
        {tab === 'compare' && <ModelComparePanel />}
        {tab === 'automl' && <AutoMLPanel onUseModel={useInPlayground} />}
        {tab === 'deployments' && <DeploymentsPanel defaultModelId={playgroundModel} />}
        {tab === 'spaces' && <SpacesPanel defaultModelId={playgroundModel} />}

        {tab === 'bench' && (
          <section className="rounded-2xl border border-white/10 bg-[#111] p-5">
            <PipingProvider>
              <MlActionPanel />
            </PipingProvider>
          </section>
        )}
        {tab === 'arxiv' && (
          <section className="rounded-2xl border border-white/10 bg-[#111] p-5">
            <ArxivPanel domain="ml" title="arXiv · Machine Learning (cs.LG)" />
          </section>
        )}
        {tab === 'repos' && (
          <section className="rounded-2xl border border-white/10 bg-[#111] p-5">
            <MlRepos />
          </section>
        )}

        <div className="mt-6">
          <RealtimeDataPanel data={realtimeInsights} />
        </div>

        <CrossLensRecentsPanel lensId="ml" sinceDays={7} limit={6} hideWhenEmpty className="mt-8" />

        {/* FIX-ml-009 (d): on phones the shared Help button anchors the
            bottom-right corner and covered this FAB's label; the FAB
            rides one row higher on small screens (desktop unchanged). */}
        <button
          type="button"
          onClick={() => setTab('playground')}
          title="Run a model (N)"
          className="fixed bottom-28 right-4 z-30 inline-flex items-center gap-2 rounded-full bg-teal-400 px-6 py-3.5 text-[15px] font-medium text-black shadow-[0_8px_32px_rgba(45,212,191,0.25)] transition-colors hover:bg-teal-300 sm:bottom-8 sm:right-8"
        >
          <TestTube className="h-4 w-4" />
          Run a model
        </button>
      </div>
    </LensShell>
  );
}
