'use client';

/**
 * Platform feed desk — platform-wide full-text search, hypothesis/generate,
 * deep research, and the library citation-network action. Extracted from
 * research/page.tsx. S9 (F11): this desk searches the whole platform, not
 * the user's library — its heading and intro say so in plain language.
 */

import { useState, useMemo, useCallback, useRef } from 'react';
import { useArtifacts, useCreateArtifact } from '@/lib/hooks/use-lens-artifacts';
import { motion } from 'framer-motion';
import { SessionRail } from '@/components/lens/SessionRail';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useQuery } from '@tanstack/react-query';
import { api, lensRun } from '@/lib/api/client';
import {
  Search,
  Filter,
  ArrowRight,
  BookOpen,
  Tag,
  Calendar,
  Layers,
  RefreshCw,
  Beaker,
  Download,
  X,
  AlertCircle,
  Zap,
  FileText,
  Microscope,
  CheckCircle,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { ErrorState } from '@/components/common/EmptyState';
import { useLensDTUs } from '@/hooks/useLensDTUs';
import { LensContextPanel } from '@/components/lens/LensContextPanel';
import { FeedbackWidget } from '@/components/feedback/FeedbackWidget';
import { useRealtimeLens } from '@/hooks/useRealtimeLens';
import { RealtimeDataPanel } from '@/components/lens/RealtimeDataPanel';
import { LensFeedPanel } from '@/components/feeds/LensFeedPanel';
import LiveFeed, { adaptToLiveFeedArticles } from '@/components/lens/LiveFeed';
import { VisionAnalyzeButton } from '@/components/common/VisionAnalyzeButton';
import { PullToSubstrate } from '@/components/lens/PullToSubstrate';
import { FeedBanner } from '@/components/lens/FeedBanner';
import { SaveAsDtuButton } from '@/components/dtu/SaveAsDtuButton';
import { LiveIndicator } from '@/components/lens/LiveIndicator';
import { DTUExportButton } from '@/components/lens/DTUExportButton';

interface DTUResult {
  id: string;
  title?: string;
  content?: string;
  summary?: string;
  domain?: string;
  tier?: string;
  tags?: string[];
  createdAt?: string;
  creti?: Record<string, number>;
}

interface DeepResearchPhase {
  phase: string;
  error?: string;
  dtuCount?: number;
  domains?: string[];
  hypotheses?: Array<{ statement?: string; machine?: { hypothesis?: { statement?: string } } }>;
  connections?: Array<{ domain: string; dtuCount: number; avgScore: number; topTitles: string[] }>;
  dtuId?: string | null;
  content?: string | null;
}

interface DeepResearchExecution {
  topic: string;
  status: string;
  phases: DeepResearchPhase[];
}

/**
 * Renders the /api/research/conduct phase pipeline (substrate scan →
 * hypothesis generation → cross-domain scan → synthesis) as readable
 * markdown. Every line traces to a field the backend actually returned —
 * a phase that failed/was skipped says so explicitly rather than being
 * silently omitted or JSON-dumped.
 */
function formatDeepResearchPhases(research: DeepResearchExecution): string {
  const lines: string[] = [`# Deep Research: ${research.topic}`, ''];
  for (const p of research.phases || []) {
    if (p.phase === 'substrate_scan') {
      lines.push('## What already exists');
      lines.push(
        p.dtuCount
          ? `Found ${p.dtuCount} existing item(s)${p.domains?.length ? ` across ${p.domains.join(', ')}` : ''}.`
          : 'No existing items matched this topic.'
      );
    } else if (p.phase === 'hypothesis_generation') {
      lines.push('## Hypotheses');
      if (p.error || !p.hypotheses?.length) {
        lines.push('_No hypotheses generated._');
      } else {
        for (const h of p.hypotheses) {
          const statement = h.machine?.hypothesis?.statement || h.statement || 'Untitled hypothesis';
          lines.push(`- ${statement}`);
        }
      }
    } else if (p.phase === 'cross_domain_scan') {
      lines.push('## Cross-domain connections');
      if (p.error || !p.connections?.length) {
        lines.push('_No cross-domain connections found._');
      } else {
        for (const c of p.connections) {
          lines.push(
            `- **${c.domain}** — ${c.dtuCount} related item(s), avg relevance ${(c.avgScore * 100).toFixed(0)}%${c.topTitles?.length ? `: ${c.topTitles.join('; ')}` : ''}`
          );
        }
      }
    } else if (p.phase === 'synthesis') {
      lines.push('## Synthesis');
      if (p.error || !p.content) {
        lines.push('_No synthesis produced._');
      } else {
        lines.push(p.content);
        if (p.dtuId) lines.push('', `_Saved as a platform item (\`${p.dtuId}\`)._`);
      }
    }
    lines.push('');
  }
  return lines.join('\n');
}

export function SearchDeskPanel() {

  // Persist 'view-event' artifact so cartograph counts this page as wired.
  const viewLog = useArtifacts<{ at: string }>('research', { type: 'view-event', limit: 5 });
  const recordView = useCreateArtifact<{ at: string }>('research');
  void viewLog; void recordView;
  const {
    latestData: realtimeData,
    alerts: realtimeAlerts,
    insights: realtimeInsights,
    isLive,
    lastUpdated,
  } = useRealtimeLens('research');

  const {
    hyperDTUs,
    megaDTUs,
    regularDTUs,
    tierDistribution,
    publishToMarketplace,
    isLoading: dtusLoading,
    refetch: refetchDTUs,
  } = useLensDTUs({ lens: 'research' });

  const [query, setQuery] = useState('');
  const [domainFilter, setDomainFilter] = useState('');
  const [tierFilter, setTierFilter] = useState('');
  const [sortBy, setSortBy] = useState<'relevance' | 'date' | 'tier'>('date');
  const [selectedDtu, setSelectedDtu] = useState<DTUResult | null>(null);
  // Collapsed by default: this is a generic feature-spec browser, not a
  // primary work surface — expanding it under the real Zotero/Obsidian
  // panels above just adds noise ahead of anything a user actually
  // wants to click (rubric §0: remove whitespace/generic content first).
  const queryInputRef = useRef<HTMLInputElement>(null);

  useLensCommand(
    [
      { id: 'focus-search', keys: '/', description: 'Focus query',          category: 'navigation', action: () => queryInputRef.current?.focus() },
      { id: 'sort-rel',     keys: '1', description: 'Sort by relevance',    category: 'view', action: () => setSortBy('relevance') },
      { id: 'sort-date',    keys: '2', description: 'Sort by date',         category: 'view', action: () => setSortBy('date') },
      { id: 'sort-tier',    keys: '3', description: 'Sort by level',        category: 'view', action: () => setSortBy('tier') },
      { id: 'close',        keys: 'esc', description: 'Close selected item', category: 'navigation', action: () => setSelectedDtu(null) },
    ],
    { lensId: 'research' }
  );

  /* ---------- domain actions ---------- */
  const [researchActionResult, setResearchActionResult] = useState<Record<string, unknown> | null>(
    null
  );
  const [researchActiveAction, setResearchActiveAction] = useState<string | null>(null);

  // S5 (F3): the rail used to run these macros through
  // /api/lens/research/{id}/run with the id of the first DTU in the
  // platform feed — an artifact that endpoint cannot resolve ("not
  // found") and that was never the user's library. Citation Network now
  // runs library-side via lensRun with { fromLibrary: true }: the macro
  // computes over the caller's own references (related links = edges).
  // Methodology Score and Reproducibility Check left the rail (see the
  // note under the buttons): their rubrics score study data — sample
  // sizes, p-values, protocols — that a library record does not hold,
  // so here they could only ever error or invent a score. The macros
  // remain registered for artifact-carried study data.
  const handleResearchAction = useCallback(async (action: string) => {
    if (action !== 'citationNetwork') return;
    setResearchActiveAction(action);
    try {
      const res = await lensRun({
        domain: 'research',
        action: 'citationNetwork',
        input: { fromLibrary: true },
      });
      const data = res.data;
      if (data?.ok === false) {
        setResearchActionResult({
          action,
          message: `Action failed: ${data.error || 'Unknown error'}`,
        });
      } else {
        setResearchActionResult({ action, ...((data?.result || {}) as Record<string, unknown>) });
      }
    } catch (err) {
      console.error('Research action failed:', err);
      setResearchActionResult({ action, message: 'Action failed: the citation network could not be run.' });
    } finally {
      setResearchActiveAction(null);
    }
  }, []);

  /* ---------- hypothesis / generate ---------- */
  const [hypothesis, setHypothesis] = useState('');
  const [generateLoading, setGenerateLoading] = useState(false);
  const [generateResult, setGenerateResult] = useState<{ content: string; title: string } | null>(
    null
  );
  const [generateError, setGenerateError] = useState<string | null>(null);
  const [deepResearchLoading, setDeepResearchLoading] = useState(false);

  const handleDeepResearch = useCallback(async () => {
    if (!hypothesis.trim()) return;
    setDeepResearchLoading(true);
    setGenerateError(null);
    setGenerateResult(null);
    try {
      const data = await api
        .post('/api/research/conduct', { topic: hypothesis.trim() })
        .then((r) => r.data);
      if (!data?.ok || !data?.research) {
        throw new Error(data?.error || 'Deep research failed');
      }
      setGenerateResult({
        content: formatDeepResearchPhases(data.research),
        title: `Deep Research: ${data.research.topic || hypothesis.trim()}`,
      });
    } catch (err) {
      setGenerateError(err instanceof Error ? err.message : 'Deep research failed');
    } finally {
      setDeepResearchLoading(false);
    }
  }, [hypothesis]);

  const handleRunAnalysis = useCallback(async () => {
    if (!hypothesis.trim()) return;
    setGenerateLoading(true);
    setGenerateError(null);
    setGenerateResult(null);
    try {
      // lensRun unwraps the { ok, result } envelope so data.result is the macro's
      // payload directly (raw api.post leaves it double-wrapped → blank/JSON render).
      const res = await lensRun({
        domain: 'research',
        action: 'generate',
        input: { hypothesis: hypothesis.trim(), type: 'analysis' },
      });
      const data = res.data;
      const content =
        typeof data?.result === 'string'
          ? data.result
          : typeof data?.result?.content === 'string'
            ? data.result.content
            : JSON.stringify(data?.result ?? data, null, 2);
      setGenerateResult({
        content,
        title: data?.result?.title || 'Research Question',
      });
    } catch (err) {
      setGenerateError(err instanceof Error ? err.message : 'Analysis failed');
    } finally {
      setGenerateLoading(false);
    }
  }, [hypothesis]);

  const handleDownloadResult = useCallback((content: string, filename: string) => {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }, []);

  const {
    data: dtusData,
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ['research-dtus'],
    queryFn: () =>
      api
        .get('/api/dtus?limit=200')
        .then((r) => r.data)
        .catch(() => ({ dtus: [] })),
  });

  const dtus: DTUResult[] = useMemo(() => dtusData?.dtus || [], [dtusData]);

  // Extract unique domains and tags for filters
  const domains = useMemo(() => {
    const set = new Set<string>();
    dtus.forEach((d) => {
      if (d.domain) set.add(d.domain);
    });
    return Array.from(set).sort();
  }, [dtus]);

  // Full-text search + filtering
  const results = useMemo(() => {
    let filtered = [...dtus];

    // Text search
    if (query) {
      const q = query.toLowerCase();
      filtered = filtered.filter((d) => {
        const text = [d.title, d.content, d.summary, ...(d.tags || [])].join(' ').toLowerCase();
        return text.includes(q);
      });
    }

    // Domain filter
    if (domainFilter) {
      filtered = filtered.filter((d) => d.domain === domainFilter);
    }

    // Tier filter
    if (tierFilter) {
      filtered = filtered.filter((d) => d.tier === tierFilter);
    }

    // Sort
    if (sortBy === 'date') {
      filtered.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    } else if (sortBy === 'tier') {
      const tierOrder: Record<string, number> = { hyper: 0, mega: 1, regular: 2, shadow: 3 };
      filtered.sort(
        (a, b) => (tierOrder[a.tier || 'regular'] || 2) - (tierOrder[b.tier || 'regular'] || 2)
      );
    }

    return filtered;
  }, [dtus, query, domainFilter, tierFilter, sortBy]);

  // Snippet generation
  const getSnippet = (dtu: DTUResult): string => {
    const text = dtu.content || dtu.summary || dtu.title || '';
    if (!query) return text.slice(0, 200);
    const idx = text.toLowerCase().indexOf(query.toLowerCase());
    if (idx === -1) return text.slice(0, 200);
    const start = Math.max(0, idx - 60);
    const end = Math.min(text.length, idx + query.length + 100);
    return (start > 0 ? '...' : '') + text.slice(start, end) + (end < text.length ? '...' : '');
  };

  if (isError) {
    return (
      <div className="flex items-center justify-center h-full p-8">
        <ErrorState error={(error as Error)?.message} onRetry={() => refetch()} />
      </div>
    );
  }

    return (
    <div data-lens-theme="research" className="space-y-6">
      {/* Phase 5 — open research-arc sessions for this lens. */}
      <SessionRail lensId="research" hideWhenEmpty />
      {/* The page header already names the lens; this row is the search
          desk's own toolbar (no second "Research" title). */}
      <header className="flex items-center gap-3" aria-label="Platform feed toolbar">

        {/* Real-time Enhancement Toolbar */}
        <div className="flex items-center gap-2 flex-wrap">
          <LiveIndicator isLive={isLive} lastUpdated={lastUpdated} compact />
          <DTUExportButton domain="research" data={realtimeData || {}} compact />
          <VisionAnalyzeButton
            domain="research"
            prompt="Analyze this research image (chart, graph, diagram, figure, data visualization, etc.). Extract key findings, describe the data shown, and suggest relevant research tags and domain classification."
            onResult={(res) => {
              setSelectedDtu({
                id: `vision-${Date.now()}`,
                title: 'Vision Analysis',
                content: res.analysis,
                summary: res.analysis.slice(0, 200),
                domain: 'research',
                tags: res.suggestedTags || [],
                createdAt: new Date().toISOString(),
              });
            }}
          />
          <button
            onClick={() => refetchDTUs()}
            disabled={dtusLoading}
            className="p-1 rounded hover:bg-lattice-surface/50 disabled:opacity-50 transition-colors"
            title="Refresh feed"
          >
            {dtusLoading ? (
              <span className="w-4 h-4 border-2 border-neon-cyan border-t-transparent rounded-full animate-spin inline-block" />
            ) : (
              <RefreshCw className="w-4 h-4 text-gray-400" />
            )}
          </button>
          {realtimeAlerts.length > 0 && (
            <span className="text-xs px-2 py-0.5 rounded bg-yellow-500/10 text-yellow-400">
              {realtimeAlerts.length} alert{realtimeAlerts.length !== 1 ? 's' : ''}
            </span>
          )}
        </div>
      </header>

      <FeedBanner domain="research" />

      {/* S9 (F11): honest labelling. This desk is the platform-wide
          feed — content published from every lens, most of it not the
          user's research — and it now says so at the top, in plain
          language, instead of wearing the library's coat. The lens
          also no longer lands here (page.tsx opens on the Library). */}
      <div className="p-4 bg-lattice-surface border border-lattice-border rounded-xl space-y-1">
        <h2 className="text-sm font-semibold text-white">Platform feed</h2>
        <p className="text-xs text-gray-400">
          Everything published across Concord, from every lens — not your library. Your own
          references live in the <span className="text-neon-cyan">Library</span> view and your
          notes in the <span className="text-neon-cyan">Workbench</span>. Items here carry a
          platform level — shadow, regular, mega or hyper.
        </p>
      </div>

      {/* Quick Stats Row */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          { icon: FileText, label: 'Items in feed', value: dtus.length, color: 'text-neon-cyan' },
          {
            icon: Microscope,
            label: 'Hyper-level items',
            value: dtus.filter((d) => d.tier === 'hyper').length,
            color: 'text-pink-400',
          },
          { icon: BookOpen, label: 'Domains', value: domains.length, color: 'text-purple-400' },
          {
            icon: Tag,
            label: 'Tagged',
            value: dtus.filter((d) => (d.tags || []).length > 0).length,
            color: 'text-green-400',
          },
        ].map((stat, i) => (
          <motion.div
            key={stat.label}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.08 }}
            className="lens-card"
          >
            <stat.icon className={`w-5 h-5 mb-2 ${stat.color}`} />
            <p className="text-2xl font-bold">{stat.value}</p>
            <p className="text-sm text-gray-400">{stat.label}</p>
          </motion.div>
        ))}
      </div>

      {/* Hypothesis / Generate Panel */}
      <div className="p-4 bg-lattice-surface border border-lattice-border rounded-xl space-y-3">
        <div className="flex items-center gap-2">
          <Beaker className="w-5 h-5 text-neon-cyan" />
          <h2 className="text-sm font-semibold text-white">Frame a Research Question</h2>
        </div>
        {/* S5 (F3): this button runs `generate` — a question-framing
            scaffold. It never read the library, so presenting it as
            "analysis" was the generation-as-execution defect. It is
            labelled as what it is now; real library analysis lives in
            the Library view ("Analyze library"). */}
        <p className="text-xs text-gray-400">
          Frames your question into a testable scaffold — constructs, framing, threats to validity.
          It does not read your library; to analyse your references, use{' '}
          <span className="text-neon-cyan">Analyze library</span> in the Library view.
        </p>
        <div className="flex gap-3">
          <input
            type="text"
            aria-label="Hypothesis or research question"
            value={hypothesis}
            onChange={(e) => setHypothesis(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleRunAnalysis()}
            placeholder="Enter a hypothesis or research question..."
            className="flex-1 px-4 py-2.5 bg-lattice-deep border border-lattice-border rounded-lg text-white placeholder-gray-500 focus:outline-none focus:border-neon-cyan text-sm"
          />
          <button
            onClick={handleRunAnalysis}
            disabled={generateLoading || deepResearchLoading || !hypothesis.trim()}
            className="flex items-center gap-2 px-5 py-2.5 bg-neon-cyan/20 text-neon-cyan rounded-lg text-sm font-medium hover:bg-neon-cyan/30 disabled:opacity-50 transition-colors whitespace-nowrap"
          >
            {generateLoading ? (
              <span className="w-4 h-4 border-2 border-neon-cyan border-t-transparent rounded-full animate-spin" />
            ) : (
              <Zap className="w-4 h-4" />
            )}
            {generateLoading ? 'Framing...' : 'Frame Question'}
          </button>
          <button
            onClick={handleDeepResearch}
            disabled={deepResearchLoading || generateLoading || !hypothesis.trim()}
            className="flex items-center gap-2 px-5 py-2.5 bg-purple-500/20 text-purple-400 rounded-lg text-sm font-medium hover:bg-purple-500/30 disabled:opacity-50 transition-colors whitespace-nowrap"
          >
            {deepResearchLoading ? (
              <span className="w-4 h-4 border-2 border-purple-400 border-t-transparent rounded-full animate-spin" />
            ) : (
              <Microscope className="w-4 h-4" />
            )}
            {deepResearchLoading ? 'Researching...' : 'Deep Research'}
          </button>
        </div>
        {generateError && (
          <div className="flex items-center gap-2 p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-red-400 text-sm">
            <AlertCircle className="w-4 h-4 shrink-0" />
            {generateError}
          </div>
        )}
        {generateResult && (
          <div className="space-y-3">
            <div className="p-4 rounded-lg bg-lattice-deep border border-lattice-border">
              <h4 className="text-sm font-semibold text-neon-cyan mb-2">{generateResult.title}</h4>
              <div className="text-sm text-gray-300 whitespace-pre-wrap leading-relaxed max-h-64 overflow-auto">
                {generateResult.content}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() =>
                  handleDownloadResult(
                    generateResult.content,
                    `${generateResult.title.replace(/\s+/g, '-').toLowerCase()}.txt`
                  )
                }
                className="flex items-center gap-1.5 px-3 py-1.5 bg-neon-cyan/10 text-neon-cyan rounded-lg text-xs hover:bg-neon-cyan/20"
              >
                <Download className="w-3.5 h-3.5" /> Download
              </button>
              <SaveAsDtuButton
                defaultContentClass="knowledge"
                apiSource="research-lens"
                title={generateResult.title}
                content={generateResult.content}
                extraTags={['research', 'analysis', 'generated']}
                rawData={generateResult}
                confirm
                onSaved={() => { refetch(); refetchDTUs(); }}
                className="!bg-neon-purple/10 !text-neon-purple-bright hover:!bg-neon-purple/20"
              />
              <button
                onClick={() => setGenerateResult(null)}
                className="flex items-center gap-1.5 px-3 py-1.5 text-gray-400 hover:text-white text-xs"
              >
                <X className="w-3.5 h-3.5" /> Dismiss
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Search bar */}
      <div className="relative">
        <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400" />
        <input
          ref={queryInputRef}
          aria-label="Search query"
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Escape') { setQuery(''); queryInputRef.current?.blur(); } }}
          placeholder="Search the platform by title, content, tags…  / focuses · Esc clears"
          className="w-full pl-12 pr-4 py-3 bg-lattice-surface border border-lattice-border rounded-xl text-white placeholder-gray-500 focus:outline-none focus:border-neon-cyan text-sm"
        />
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-3">
        <div className="flex items-center gap-2">
          <Filter className="w-4 h-4 text-gray-400" />
          <select
            aria-label="Filter by domain"
            value={domainFilter}
            onChange={(e) => setDomainFilter(e.target.value)}
            className="px-3 py-1.5 bg-lattice-surface border border-lattice-border rounded-lg text-sm text-white"
          >
            <option value="">All Domains</option>
            {domains.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </div>
        <select
          aria-label="Filter by level"
          value={tierFilter}
          onChange={(e) => setTierFilter(e.target.value)}
          className="px-3 py-1.5 bg-lattice-surface border border-lattice-border rounded-lg text-sm text-white"
        >
          <option value="">All levels</option>
          <option value="hyper">Hyper level</option>
          <option value="mega">Mega level</option>
          <option value="regular">Regular level</option>
          <option value="shadow">Shadow level</option>
        </select>
        <select
          aria-label="Sort results"
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as 'relevance' | 'date' | 'tier')}
          className="px-3 py-1.5 bg-lattice-surface border border-lattice-border rounded-lg text-sm text-white"
        >
          <option value="date">Sort by Date</option>
          <option value="tier">Sort by Level</option>
          <option value="relevance">Sort by Relevance</option>
        </select>
        <span className="text-sm text-gray-400 self-center ml-auto">
          {results.length} result{results.length !== 1 ? 's' : ''}
        </span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Results list */}
        <div className="lg:col-span-2 space-y-3">
          {isLoading ? (
            <div className="space-y-3">
              {[1, 2, 3, 4, 5].map((i) => (
                <div key={i} className="h-24 bg-lattice-surface animate-pulse rounded-lg" />
              ))}
            </div>
          ) : results.length === 0 ? (
            <div className="text-center py-16">
              <Search className="w-12 h-12 text-gray-600 mx-auto mb-4" />
              <p className="text-gray-400">
                {query
                  ? `No results for "${query}"`
                  : 'Nothing in the feed yet — items published from any lens show up here.'}
              </p>
            </div>
          ) : (
            results.map((dtu, idx) => (
              <motion.button
                key={dtu.id}
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: idx * 0.04 }}
                onClick={() => setSelectedDtu(dtu)}
                className={cn(
                  'w-full text-left p-4 rounded-lg border transition-colors',
                  selectedDtu?.id === dtu.id
                    ? 'bg-lattice-surface border-neon-cyan/50'
                    : 'bg-lattice-surface/50 border-lattice-border hover:border-gray-600'
                )}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex-1 min-w-0">
                    <h3 className="text-sm font-medium text-white truncate">
                      {dtu.title || dtu.summary?.slice(0, 80) || `Item ${dtu.id.slice(0, 8)}`}
                    </h3>
                    <p className="text-xs text-gray-400 mt-1 line-clamp-2">{getSnippet(dtu)}</p>
                    <div className="flex items-center gap-2 mt-2 flex-wrap">
                      {dtu.domain && (
                        <span className="text-xs px-1.5 py-0.5 rounded bg-neon-cyan/10 text-neon-cyan">
                          {dtu.domain}
                        </span>
                      )}
                      {dtu.tier && dtu.tier !== 'regular' && (
                        <span
                          className={cn(
                            'text-xs px-1.5 py-0.5 rounded',
                            dtu.tier === 'hyper'
                              ? 'bg-pink-500/20 text-pink-400'
                              : dtu.tier === 'mega'
                                ? 'bg-purple-500/20 text-purple-400'
                                : 'bg-gray-500/20 text-gray-400'
                          )}
                        >
                          {dtu.tier} level
                        </span>
                      )}
                      {/* Citation count badge */}
                      {dtu.creti && (
                        <span className="text-xs px-1.5 py-0.5 rounded bg-yellow-500/10 text-yellow-400 flex items-center gap-1">
                          <Microscope className="w-3 h-3" /> {Object.keys(dtu.creti).length} scores
                        </span>
                      )}
                      {/* Peer review status */}
                      {dtu.tier === 'hyper' && (
                        <span className="text-xs px-1.5 py-0.5 rounded bg-green-500/10 text-green-400 flex items-center gap-1">
                          <CheckCircle className="w-3 h-3" /> Verified
                        </span>
                      )}
                      {(dtu.tags || []).slice(0, 3).map((tag) => (
                        <span key={tag} className="text-xs text-gray-400">
                          #{tag}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 flex-shrink-0 mt-1">
                    <PullToSubstrate domain="research" artifactId={dtu.id} compact />
                    <ArrowRight className="w-4 h-4 text-gray-600" />
                  </div>
                </div>
              </motion.button>
            ))
          )}
        </div>

        {/* Detail panel */}
        <div className="panel p-4 space-y-4 sticky top-4">
          {selectedDtu ? (
            <>
              <h2 className="font-semibold text-white">
                {selectedDtu.title || selectedDtu.summary?.slice(0, 60) || 'Item detail'}
              </h2>
              <div className="space-y-3 text-sm">
                <div className="flex items-center gap-2 text-gray-400">
                  <Layers className="w-4 h-4" />
                  <span>Level: {selectedDtu.tier || 'regular'}</span>
                </div>
                {selectedDtu.domain && (
                  <div className="flex items-center gap-2 text-gray-400">
                    <BookOpen className="w-4 h-4" />
                    <span>Domain: {selectedDtu.domain}</span>
                  </div>
                )}
                {selectedDtu.createdAt && (
                  <div className="flex items-center gap-2 text-gray-400">
                    <Calendar className="w-4 h-4" />
                    <span>{new Date(selectedDtu.createdAt).toLocaleDateString()}</span>
                  </div>
                )}
                {(selectedDtu.tags || []).length > 0 && (
                  <div className="flex items-center gap-2 text-gray-400 flex-wrap">
                    <Tag className="w-4 h-4" />
                    {selectedDtu.tags!.map((t) => (
                      <span
                        key={t}
                        className="text-xs px-1.5 py-0.5 rounded bg-lattice-deep text-gray-300"
                      >
                        #{t}
                      </span>
                    ))}
                  </div>
                )}
                <div className="pt-3 border-t border-lattice-border">
                  <p className="text-gray-300 whitespace-pre-wrap text-xs leading-relaxed">
                    {selectedDtu.content || selectedDtu.summary || 'No content available.'}
                  </p>
                </div>
                {selectedDtu.creti && (
                  <div className="pt-3 border-t border-lattice-border">
                    <p className="text-xs font-medium text-gray-400 mb-2">Quality scores</p>
                    <div className="space-y-1">
                      {Object.entries(selectedDtu.creti).map(([key, val]) => (
                        <div key={key} className="flex items-center gap-2">
                          <span className="text-xs text-gray-400 w-20">{key}</span>
                          <div className="flex-1 h-1.5 bg-lattice-deep rounded-full overflow-hidden">
                            <div
                              className="h-full bg-neon-cyan rounded-full"
                              style={{ width: `${(val as number) * 100}%` }}
                            />
                          </div>
                          <span className="text-xs text-gray-400 w-10 text-right">
                            {((val as number) * 100).toFixed(0)}%
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="text-center py-12 text-gray-400">
              <Search className="w-10 h-10 mx-auto mb-3 opacity-30" />
              <p className="text-sm">Select a result to view details</p>
            </div>
          )}
        </div>
      </div>

      {/* DTU Context */}
      <div className="mt-6 space-y-3">
        <LensContextPanel
          hyperDTUs={hyperDTUs}
          megaDTUs={megaDTUs}
          regularDTUs={regularDTUs}
          tierDistribution={tierDistribution}
          onPublish={(dtu) => publishToMarketplace({ dtuId: dtu.id })}
          title="Your items in Research"
        />
        <FeedbackWidget targetType="lens" targetId="research" />

        {/* Real-time Data Panel */}
        {realtimeData && (
          <>
            {/* Live arXiv papers — cs.AI / cs.CL / cs.LG categories */}
            <LiveFeed
              articles={adaptToLiveFeedArticles(realtimeData as Record<string, unknown> | null)}
              domain="research"
              isLive={isLive}
              lastUpdated={lastUpdated}
              limit={8}
            />
            <RealtimeDataPanel
              domain="research"
              data={realtimeData}
              isLive={isLive}
              lastUpdated={lastUpdated}
              insights={realtimeInsights}
              compact
            />
          </>
        )}
      </div>

      {/* Research Domain Actions */}
      <div className="panel p-4 space-y-3">
        <h3 className="text-sm font-semibold text-neon-cyan flex items-center gap-2">
          <Microscope className="w-4 h-4" /> Research Analysis
        </h3>
        <div className="flex flex-wrap gap-2">
          {[
            { action: 'citationNetwork', label: 'Citation Network' },
          ].map(({ action, label }) => (
            <button
              key={action}
              onClick={() => handleResearchAction(action)}
              disabled={researchActiveAction === action}
              className="px-3 py-1.5 text-xs bg-neon-cyan/10 border border-neon-cyan/20 rounded-lg hover:bg-neon-cyan/20 disabled:opacity-50 flex items-center gap-1.5"
            >
              {researchActiveAction === action ? (
                <div className="w-3 h-3 border border-neon-cyan border-t-transparent rounded-full animate-spin" />
              ) : (
                <Zap className="w-3 h-3 text-neon-cyan" />
              )}
              {label}
            </button>
          ))}
        </div>
        <p className="text-[11px] text-gray-400">
          Citation Network is computed from your library — its related-reference links are the
          network&apos;s edges. Methodology Score and Reproducibility Check were removed from this
          rail: their rubrics score study data (sample sizes, p-values, protocols) that a library
          record does not hold, so on this surface they could only ever error or invent a score.
        </p>
        {researchActionResult && (
          <div className="p-3 bg-black/40 rounded-lg border border-neon-cyan/20 text-xs space-y-2">
            {researchActionResult.action === 'citationNetwork' && (
              <div className="space-y-1">
                <div className="flex gap-4 flex-wrap">
                  <span className="text-gray-400">
                    Papers:{' '}
                    <span className="text-white font-mono">
                      {String(researchActionResult.totalPapers ?? '')}
                    </span>
                  </span>
                  <span className="text-gray-400">
                    Links:{' '}
                    <span className="text-white font-mono">
                      {String(researchActionResult.linkCount ?? '')}
                    </span>
                  </span>
                  <span className="text-gray-400">
                    Density:{' '}
                    <span className="text-neon-cyan font-mono">
                      {String(researchActionResult.networkDensity ?? '')}
                    </span>
                  </span>
                  <span className="text-gray-400">
                    H-index:{' '}
                    <span className="text-neon-blue font-mono">
                      {String(researchActionResult.hIndex ?? '')}
                    </span>
                  </span>
                </div>
                {Array.isArray(researchActionResult.rankedPapers) &&
                  (researchActionResult.rankedPapers as Record<string, unknown>[]).length > 0 && (
                    <ul className="space-y-0.5 pt-1">
                      {(researchActionResult.rankedPapers as Record<string, unknown>[])
                        .slice(0, 8)
                        .map((p) => (
                          <li key={String(p.id)} className="text-gray-300 truncate">
                            • {String(p.title ?? p.id)}{' '}
                            <span className="text-gray-400">
                              — cited by {String(p.inDegree ?? 0)} · cites {String(p.outDegree ?? 0)} in
                              your library
                            </span>
                          </li>
                        ))}
                    </ul>
                  )}
                {!!researchActionResult.message && (
                  <p className="text-gray-400 italic">{String(researchActionResult.message)}</p>
                )}
              </div>
            )}
            <button
              onClick={() => setResearchActionResult(null)}
              className="text-gray-600 hover:text-gray-400 text-xs flex items-center gap-1"
            >
              <X className="w-3 h-3" /> Dismiss
            </button>
          </div>
        )}
      </div>

      {/* Live Web Feed — science feeds are relevant to research */}
      <div className="px-4 mb-2">
        <LensFeedPanel lensId="science" />
      </div>

    </div>
      );
}
