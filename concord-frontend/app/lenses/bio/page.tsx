'use client';

import { useLensNav } from '@/hooks/useLensNav';
import { LensShell } from '@/components/lens/LensShell';
import { NorthStarFrame } from '@/components/lens/NorthStarFrame';
import { DepthBadge } from '@/components/lens/DepthBadge';
import { ArxivPanel } from '@/components/research/ArxivPanel';
import { PubMedPanel } from '@/components/research/PubMedPanel';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useQuery } from '@tanstack/react-query';
import { apiHelpers, lensRun } from '@/lib/api/client';
import { useLensData } from '@/lib/hooks/use-lens-data';
import BioWorkbench from '@/components/bio/BioWorkbench';
import { MolecularWorkbench } from '@/components/bio/MolecularWorkbench';
import { SequenceAnalyzer } from '@/components/bio/SequenceAnalyzer';
import { BioActionPanel } from '@/components/bio/BioActionPanel';
import { BioResearchPanel } from '@/components/bio/BioResearchPanel';
import { PipingProvider } from '@/components/panel-polish';
import { useState, useMemo } from 'react';
import { Dna, Activity, Heart, Brain, Microscope, AlertTriangle, Bug, Wand2, BookOpen, FlaskConical } from 'lucide-react';
import { ErrorState } from '@/components/common/EmptyState';
import { useRealtimeLens } from '@/hooks/useRealtimeLens';
import { DTUExportButton } from '@/components/lens/DTUExportButton';
import { RealtimeDataPanel } from '@/components/lens/RealtimeDataPanel';
import LiveFeed, { adaptToLiveFeedArticles } from '@/components/lens/LiveFeed';

interface BioMetric {
  name: string;
  value: number;
}

interface GrowthOrgan {
  name: string;
  active: boolean;
  lastActivation?: string;
}

type BioTab = 'organisms' | 'experiments' | 'sequences' | 'analyzer' | 'literature' | 'actions';

const TABS: {key: BioTab; label: string; keys: string; hint: string; icon: typeof Bug }[] = [
  { key: 'organisms', label: 'Organisms', keys: 'o', hint: 'Bio age, systems, growth organs and homeostasis', icon: Bug },
  { key: 'experiments', label: 'Experiments', keys: 'e', hint: 'Alignment, expression, phylogenetics, motifs, pathways', icon: Microscope },
  { key: 'sequences', label: 'Sequences', keys: 's', hint: 'Plasmid maps, MSA, in-silico cloning, CRISPR guides', icon: Dna },
  { key: 'analyzer', label: 'Analyzer', keys: 'a', hint: 'Sequence analyzer', icon: FlaskConical },
  { key: 'literature', label: 'Literature', keys: 'l', hint: 'arXiv q-bio, PubMed and live feeds', icon: BookOpen },
  { key: 'actions', label: 'Actions', keys: 't', hint: 'Bio action workbench', icon: Wand2 },
];

export default function BioLensPage() {
  useLensNav('bio');

  const [selectedSystem, setSelectedSystem] = useState('homeostasis');
  const [simBySystem, setSimBySystem] = useState<Record<string, { metrics: BioMetric[]; note: string }>>({});
  const [simBusy, setSimBusy] = useState(false);
  const runSimulation = async () => {
    setSimBusy(true);
    try {
      const r = await lensRun<{ metrics: BioMetric[]; note: string }>('bio', 'simulate-system', { system: selectedSystem, steps: 60 });
      if (r.data.ok && r.data.result) {
        const result = r.data.result;
        setSimBySystem((prev) => ({ ...prev, [selectedSystem]: { metrics: result.metrics, note: result.note } }));
      }
    } finally {
      setSimBusy(false);
    }
  };
  const [workbenchOpen, setWorkbenchOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<BioTab>('organisms');
  const { latestData: realtimeData, isLive, lastUpdated, insights } = useRealtimeLens('bio');

  useLensCommand(
    [
      ...TABS.map((t) => ({ id: `tab-${t.key}`, keys: t.keys, description: `${t.label} — ${t.hint}`, category: 'navigation' as const, action: () => setActiveTab(t.key) })),
      { id: 'bio-workbench', keys: 'w', description: 'Open Bio Workbench', category: 'actions' as const, action: () => setWorkbenchOpen(true) },
    ],
    { lensId: 'bio' }
  );

  const { items: bioItems, isLoading, isError: isError, error: error, refetch: refetch } = useLensData<Record<string, unknown>>('bio', 'system', { seed: [] });
  // No organism yet: the Growth OS readings below are Concord's own and read
  // as 'Bio Age 0.00 · Active Organs 0' to a biology student (Dec 25 walk).
  // Open on a biology question instead; the readings return with data.
  const bioEmpty = !isLoading && bioItems.length === 0;
  const bioData = useMemo(() => {
    if (!bioItems.length) return undefined;
    // Reconstruct the shape that templates expect from the raw API response
    const result: Record<string, unknown> = {};
    for (const item of bioItems) {
      const d = item.data as Record<string, unknown> | undefined;
      if (d) Object.assign(result, d);
    }
    return result as Record<string, unknown>;
  }, [bioItems]);

  const { data: growthData, isError: isError2, error: error2, refetch: refetch2,} = useQuery({
    queryKey: ['growth-status'],
    queryFn: () => apiHelpers.status.get().then((r) => r.data),
  });

  const systems = [
    { id: 'homeostasis', name: 'Homeostasis', icon: Heart, color: 'text-neon-pink' },
    { id: 'metabolism', name: 'Metabolism', icon: Activity, color: 'text-neon-green' },
    { id: 'neural', name: 'Neural Network', icon: Brain, color: 'text-neon-purple' },
    { id: 'genetic', name: 'Genetic Memory', icon: Dna, color: 'text-neon-blue' },
  ];


  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-full p-8">
        <div className="text-center space-y-3">
          <div className="w-8 h-8 border-2 border-neon-pink border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-sm text-gray-400">Loading...</p>
        </div>
      </div>
    );
  }

  if (isError || isError2) {
    return (
      <div className="flex items-center justify-center h-full p-8">
        <ErrorState error={error?.message || error2?.message} onRetry={() => { refetch(); refetch2(); }} />
      </div>
    );
  }
  const card = 'rounded-2xl border border-white/10 bg-[#111] p-4';
  const homeo = bioData?.homeostasis as Record<string, number> | undefined;
  const homeoRows = (['energy', 'coherence', 'stability', 'adaptation'] as const)
    .filter((k) => typeof homeo?.[k] === 'number')
    .map((k) => ({ name: k[0].toUpperCase() + k.slice(1), value: homeo![k] }));
  const sysMetrics = (bioData?.systems as Record<string, { metrics?: BioMetric[] }> | undefined)?.[selectedSystem]?.metrics;

  return (
    <LensShell lensId="bio" asMain={false}>

      <DepthBadge lensId="bio" size="sm" className="ml-2" />
      <NorthStarFrame
        lensId="bio"
        crumb="Bio"
        subtitle="Biological system simulation, Growth OS metrics and a full sequence-analysis bench."
        actions={
          <div className="flex items-center gap-3">
            {/* No LIVE pill on this lens: the pill reported the realtime
                socket's state while the tier line declares this lens
                "Real — real but static / open-access dataset". The two
                contradicted each other; the tier is the truthful claim,
                so the pill goes. (The Literature view's own feed panels
                carry their own source labels.) */}
            <DTUExportButton domain="bio" data={{}} compact prepare={async () => {
              // Export THIS lens's own saved records (saved sequences +
              // notebook entries), not the generic lens-artifact read —
              // with data={{}} alone the button declared "no saved data"
              // over a lens holding both.
              const [seqs, nb] = await Promise.all([
                lensRun<{ sequences?: unknown[] }>('bio', 'sequence-list', {}),
                lensRun<{ entries?: unknown[] }>('bio', 'notebook-list', {}),
              ]);
              const sequences = seqs.data.ok ? (seqs.data.result?.sequences ?? []) : [];
              const notebookEntries = nb.data.ok ? (nb.data.result?.entries ?? []) : [];
              if (!sequences.length && !notebookEntries.length) return {};
              return { source: 'bio-lens-records', exportedAt: new Date().toISOString(), sequences, notebookEntries };
            }} />
          </div>
        }
        tabs={TABS.map((t) => ({ id: t.key, label: t.label, icon: t.icon, keys: t.keys, hint: t.hint }))}
        activeTab={activeTab}
        onTab={(id) => setActiveTab(id as BioTab)}
        tabsLabel="Bio views"
        cta={{ label: 'Bio Workbench', icon: FlaskConical, onClick: () => setWorkbenchOpen(true), title: 'Sequence analysis, primer design, alignment, restriction mapping (W)' }}
      >
        <div className="space-y-5">
          <div className="flex items-start gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
            <p className="text-sm text-amber-200">
              Not medical advice. This lens provides biological modeling tools for educational and research purposes only. Consult qualified professionals for health decisions.
            </p>
          </div>

          {activeTab === 'organisms' && bioEmpty && (
            <section data-testid="bio-start" className={`${card} border-neon-green/30`}>
              <h2 className="text-lg font-semibold text-white">What are you studying?</h2>
              <p className="mt-1 text-sm text-gray-300">Paste a DNA, RNA or protein sequence to get its length, GC content and melting temperature, or set up an experiment.</p>
              <div className="mt-4 flex flex-wrap gap-2">
                <button type="button" onClick={() => setActiveTab('analyzer')} className="rounded-lg bg-neon-green/20 px-4 py-2 text-sm font-medium text-white hover:bg-neon-green/30">Analyze a sequence</button>
                <button type="button" onClick={() => setActiveTab('experiments')} className="rounded-lg border border-white/10 px-4 py-2 text-sm text-gray-200 hover:bg-white/5">Set up an experiment</button>
              </div>
            </section>
          )}
          {activeTab === 'organisms' && !bioEmpty && (
            <>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                {[
                  { icon: Microscope, label: 'Bio Age', value: growthData?.bioAge || '0.00', color: 'text-neon-cyan' },
                  { icon: Dna, label: 'Maturation', value: `${((growthData?.maturationLevel || 0) * 100).toFixed(1)}%`, color: 'text-neon-purple' },
                  { icon: Bug, label: 'Organisms', value: String(bioItems.length), color: 'text-neon-green' },
                  { icon: Activity, label: 'Active Organs', value: String(growthData?.organs?.filter((o: GrowthOrgan) => o.active).length || 0), color: 'text-neon-pink' },
                ].map((stat) => (
                  <div key={stat.label} className={`${card} text-center`}>
                    <stat.icon className={`mx-auto mb-2 h-6 w-6 ${stat.color}`} />
                    <p className={`text-2xl font-bold ${stat.color}`}>{stat.value}</p>
                    <p className="mt-1 text-xs text-gray-400">{stat.label}</p>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                {systems.map((system) => {
                  const Icon = system.icon;
                  return (
                    <button
                      key={system.id}
                      type="button"
                      onClick={() => setSelectedSystem(system.id)}
                      aria-pressed={selectedSystem === system.id}
                      className={`${card} text-center transition-colors hover:border-white/25 ${selectedSystem === system.id ? 'border-neon-cyan/60' : ''}`}
                    >
                      <Icon className={`mx-auto mb-2 h-8 w-8 ${system.color}`} />
                      <p className="text-sm font-medium">{system.name}</p>
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                <div className={`${card} space-y-4`}>
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="flex items-center gap-2 font-semibold">
                      <Activity className="h-4 w-4 text-neon-green" />
                      {systems.find((s) => s.id === selectedSystem)?.name} Metrics
                    </h2>
                    <button type="button" onClick={runSimulation} disabled={simBusy}
                      className="px-2.5 py-1 rounded-md border border-neon-green/40 bg-neon-green/10 text-xs text-neon-green hover:bg-neon-green/20 disabled:opacity-40">
                      {simBusy ? 'Simulating…' : 'Run simulation'}
                    </button>
                  </div>
                  {(simBySystem[selectedSystem]?.metrics ?? sysMetrics)?.map((metric: BioMetric) => (
                    <div key={metric.name} className="space-y-1">
                      <div className="flex items-center justify-between text-sm">
                        <span className="text-gray-400">{metric.name}</span>
                        <span className="font-mono">{(metric.value ?? 0).toFixed(2)}</span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-white/10">
                        <div className="h-full rounded-full bg-gradient-to-r from-neon-blue to-neon-cyan transition-all" style={{ width: `${Math.min(100, metric.value * 100)}%` }} />
                      </div>
                    </div>
                  ))}
                  {!(simBySystem[selectedSystem]?.metrics ?? sysMetrics) && (
                    <p className="py-4 text-center text-gray-400">No metrics reported for this system yet — run the simulation to produce them.</p>
                  )}
                  {simBySystem[selectedSystem] && (
                    <p className="text-[10px] text-gray-400">Simulated model output (deterministic, 60 steps) — a teaching model, not a measurement. {simBySystem[selectedSystem].note}</p>
                  )}
                </div>

                <div className={`${card} space-y-3`}>
                  <h2 className="flex items-center gap-2 font-semibold">
                    <Dna className="h-4 w-4 text-neon-purple" />
                    Growth Organs
                  </h2>
                  {(growthData?.organs ?? []).length === 0 && <p className="py-4 text-center text-gray-400">No growth organs reported yet.</p>}
                  {growthData?.organs?.map((organ: GrowthOrgan) => (
                    <div key={organ.name} className={`rounded-xl border border-white/10 bg-white/[0.03] p-3 ${organ.active ? 'border-neon-green/40' : 'opacity-60'}`}>
                      <div className="flex items-center justify-between">
                        <span className="font-medium">{organ.name}</span>
                        <span className={`rounded-full px-2 py-0.5 text-xs ${organ.active ? 'bg-neon-green/20 text-neon-green' : 'bg-gray-500/20 text-gray-400'}`}>
                          {organ.active ? 'Active' : 'Dormant'}
                        </span>
                      </div>
                      {organ.lastActivation && (
                        <p className="mt-1 text-xs text-gray-400">Last: {new Date(organ.lastActivation).toLocaleString()}</p>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {homeoRows.length > 0 && (
                <div className={card}>
                  <h2 className="mb-4 flex items-center gap-2 font-semibold">
                    <Heart className="h-4 w-4 text-neon-pink" />
                    Homeostasis Balance
                  </h2>
                  <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                    {homeoRows.map((indicator) => (
                      <div key={indicator.name} className="rounded-xl border border-white/10 bg-white/[0.03] p-3 text-center">
                        <p className="text-3xl font-bold text-neon-cyan">{(indicator.value * 100).toFixed(0)}%</p>
                        <p className="mt-1 text-sm text-gray-400">{indicator.name}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          {activeTab === 'experiments' && <BioResearchPanel />}
          {activeTab === 'sequences' && <MolecularWorkbench />}
          {activeTab === 'analyzer' && <SequenceAnalyzer />}

          {activeTab === 'literature' && (
            <>
              <ArxivPanel domain="bio" title="arXiv · Quantitative Biology" />
              <PubMedPanel domain="bio" title="PubMed · biology" initialQuery="CRISPR" />
              <div className="space-y-2">
                <p className="text-xs text-gray-400">
                  <span className="font-medium text-gray-200">Platform research wire</span> — papers from every field
                  (computer science included), not filtered to biology. For biology, the arXiv q-bio and PubMed
                  panels above are the scoped feeds.
                </p>
                <LiveFeed
                  articles={adaptToLiveFeedArticles(realtimeData as Record<string, unknown> | null)}
                  domain="research"
                  isLive={isLive}
                  lastUpdated={lastUpdated}
                  limit={8}
                />
              </div>
              <RealtimeDataPanel domain="bio" data={realtimeData} isLive={isLive} lastUpdated={lastUpdated} insights={insights} compact />
            </>
          )}

          {activeTab === 'actions' && (
            <PipingProvider>
              <BioActionPanel />
            </PipingProvider>
          )}
        </div>
      </NorthStarFrame>
      <BioWorkbench open={workbenchOpen} onClose={() => setWorkbenchOpen(false)} />
    </LensShell>
  );
}
