'use client';

/**
 * LegalCaseSearch — bespoke CourtListener case-opinion search for the
 * legal lens. Backed by the real `law.courtlistener-search` macro
 * (CourtListener REST API v4, federal + state opinions, free with
 * optional COURTLISTENER_API_TOKEN env for higher rate limits).
 *
 * A legal case-search surface.
 *
 *   • Search box with filter chips (court / date-after / date-before)
 *     plus a real Keyword vs. Semantic (natural-language) mode toggle
 *   • Multi-line result cards: case name + court + date + cited-by
 *     count + judge + snippet preview with query-term highlighting
 *   • Per-result Save-as-DTU (source: "courtlistener") + Clip-to-Folder
 *     (in-memory v1) + open-on-courtlistener external link
 *   • No-result state with broad-search retry hint
 *
 * Semantic mode (2026-07-12): sends `semantic: true` to the
 * `law.courtlistener-search` macro, which forwards CourtListener's real v4
 * `semantic=true` query param — natural-language queries return
 * conceptually-similar opinions even with no keyword overlap, instead of
 * plain BM25 keyword ranking. Off by default (byte-identical to the prior
 * keyword-only request). When a semantic score is present on a hit, it's
 * shown as a relevance percentage next to the precedential-status pill —
 * never fabricated when the backend doesn't return one.
 *
 * The "signal flag" proxy (Good Law / Caution / Negative-Treatment)
 * mentioned in research requires CourtListener's `cited_by` data which
 * isn't in the search response — left for a follow-up that adds a
 * separate macro for the cited-by count + opinion-full fetch.
 *
 * Citation graph (2026-07-16): that follow-up landed as the
 * `law.citation-graph` macro (real CourtListener `opinions-cited`
 * viewset). Each result card now has an expandable "Citing opinions"
 * section — click to fetch the real forward-citation list for that
 * opinion. CourtListener's `opinions-cited` rows only carry opinion IDs +
 * a real API resource URL (never a case name — that lives on a separate
 * `/clusters/` resource), so the list renders honest opinion-id rows
 * linking out to CourtListener, not a fabricated title. Zero citations
 * and a failed lookup both render an explicit, honest state — never a
 * fake "0 citing opinions" when the call actually failed.
 */

import { useState, useMemo, useEffect } from 'react';
import { useMutation } from '@tanstack/react-query';
import { motion, AnimatePresence } from 'framer-motion';
import {
  BookOpen, Loader2, Search, ExternalLink, Calendar, Bookmark, BookmarkCheck,
  Scale, ChevronDown, Filter, X, Sparkles, Hash, Network,
} from 'lucide-react';
import { apiHelpers } from '@/lib/api/client';
import { SaveAsDtuButton } from '@/components/dtu/SaveAsDtuButton';
import { Skeleton } from '@/components/ui';
import { CitationNetworkDiagram } from '@/components/legal/CitationNetworkDiagram';

interface SearchHit {
  id: number;
  caseName: string;
  court: string | null;
  courtId: string | null;
  dateFiled: string | null;
  absoluteUrl: string | null;
  snippet: string | null;
  citation: string[] | string | null;
  precedentialStatus: string | null;
  docketNumber: string | null;
  judges: string | null;
  author: string | null;
  bm25Score: number | null;
  semanticScore: number | null;
}

interface SearchResult {
  query: string;
  semantic: boolean;
  results: SearchHit[];
  count: number;
  totalHits: number;
  authenticatedWithToken: boolean;
  source: string;
}

interface CitationEdge {
  id: number | null;
  citingOpinionId: number | null;
  citingOpinionUrl: string | null;
  citedOpinionId: number | null;
  citedOpinionUrl: string | null;
  otherOpinionId: number | null;
  depth: number | null;
}

interface CitationGraphResult {
  opinionId: number;
  direction: 'citedBy' | 'cites';
  citations: CitationEdge[];
  count: number;
  totalHits: number;
  authenticatedWithToken: boolean;
  source: string;
}

interface MacroEnvelope<T> { ok: boolean; result?: T; error?: string; message?: string | null; setupNeeded?: boolean }

async function callMacro<T>(action: string, input: Record<string, unknown>): Promise<MacroEnvelope<T>> {
  const r = await apiHelpers.lens.runDomain('law', action, { input });
  const data = (r as { data?: { ok: boolean; result?: T } }).data;
  if (!data) return { ok: false, error: 'empty response' };
  if (data.ok && data.result && typeof data.result === 'object' && 'ok' in data.result) {
    return data.result as MacroEnvelope<T>;
  }
  return data as MacroEnvelope<T>;
}

// Top US federal courts surfaced as quick filters — long-tail accessible via free-text
const QUICK_COURTS = [
  { id: 'scotus', label: 'Supreme Court' },
  { id: 'ca1', label: '1st Cir' },
  { id: 'ca2', label: '2nd Cir' },
  { id: 'ca3', label: '3rd Cir' },
  { id: 'ca5', label: '5th Cir' },
  { id: 'ca9', label: '9th Cir' },
  { id: 'cadc', label: 'D.C. Cir' },
  { id: 'cafc', label: 'Fed Cir' },
];

export function LegalCaseSearch() {
  const [queryInput, setQueryInput] = useState('');
  const [activeQuery, setActiveQuery] = useState<string | null>(null);
  const [court, setCourt] = useState('');
  const [dateAfter, setDateAfter] = useState('');
  const [dateBefore, setDateBefore] = useState('');
  const [semantic, setSemantic] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [result, setResult] = useState<SearchResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [clipped, setClipped] = useState<Set<number>>(new Set());

  const searchQuery = useMutation({
    mutationFn: async (params: Record<string, unknown>) =>
      callMacro<SearchResult>('courtlistener-search', params),
    onSuccess: (env) => {
      if (env.ok && env.result) { setResult(env.result); setErrorMsg(null); }
      else { setResult(null); setErrorMsg((env.setupNeeded && env.message) || env.error || 'No results'); }
    },
    onError: (e: Error) => setErrorMsg(e.message),
  });

  const runSearch = (e?: React.FormEvent) => {
    e?.preventDefault();
    const q = queryInput.trim();
    if (!q) return;
    setActiveQuery(q);
    const params: Record<string, unknown> = { query: q, limit: 20 };
    if (court.trim()) params.court = court.trim();
    if (dateAfter) params.dateAfter = dateAfter;
    if (dateBefore) params.dateBefore = dateBefore;
    if (semantic) params.semantic = true;
    searchQuery.mutate(params);
  };

  const toggleClipped = (id: number) => {
    setClipped((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const hasActiveFilters = !!(court || dateAfter || dateBefore);

  return (
    <div className="space-y-4">
      <header className="flex items-center justify-between gap-3 border-b border-cyan-500/15 pb-3">
        <div className="flex items-center gap-2">
          <Scale className="h-5 w-5 text-cyan-400" />
          <h2 className="text-sm font-semibold text-white">Case Law Search</h2>
          <span className="rounded bg-lattice-elevated px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-gray-400">
            courtlistener · 9M+ opinions
          </span>
        </div>
        {result && (
          <span className="text-[11px] text-gray-400 font-mono tabular-nums">
            {result.results.length} of {result.totalHits?.toLocaleString() || '?'} hits
            {result.semantic && <span className="ml-2 text-violet-300/80">· semantic</span>}
            {result.authenticatedWithToken && <span className="ml-2 text-cyan-300/80">· authenticated</span>}
          </span>
        )}
      </header>

      <form onSubmit={runSearch} className="space-y-2">
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              value={queryInput}
              onChange={(e) => setQueryInput(e.target.value)}
              placeholder={
                semantic
                  ? 'Describe what you’re looking for, e.g. "a police officer used excessive force during a routine stop"'
                  : 'Brown v. Board · "qualified immunity" · 4th amendment search'
              }
              className="w-full rounded-md border border-lattice-border bg-lattice-void py-1.5 pl-8 pr-3 text-sm text-white placeholder-gray-600 focus:border-cyan-500/40 focus:outline-none"
            />
          </div>
          <div
            role="radiogroup"
            aria-label="Search mode"
            className="inline-flex shrink-0 items-center gap-0.5 rounded-md border border-lattice-border bg-lattice-void p-0.5"
          >
            <button
              type="button"
              role="radio"
              aria-checked={!semantic}
              onClick={() => setSemantic(false)}
              title="Keyword search — exact terms, boolean connectors"
              className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium transition-colors ${
                !semantic ? 'bg-cyan-500/15 text-cyan-200' : 'text-gray-500 hover:text-gray-300'
              }`}
            >
              <Hash className="h-3 w-3" />
              Keyword
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={semantic}
              onClick={() => setSemantic(true)}
              title="Semantic search — natural language, CourtListener v4 semantic=true"
              className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium transition-colors ${
                semantic ? 'bg-violet-500/15 text-violet-200' : 'text-gray-500 hover:text-gray-300'
              }`}
            >
              <Sparkles className="h-3 w-3" />
              Semantic
            </button>
          </div>
          <button
            type="button"
            onClick={() => setShowFilters((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs transition-colors ${
              hasActiveFilters || showFilters
                ? 'border-cyan-500/30 bg-cyan-500/10 text-cyan-300'
                : 'border-lattice-border bg-lattice-void text-gray-400 hover:text-gray-200'
            }`}
          >
            <Filter className="h-3.5 w-3.5" />
            Filters
            {hasActiveFilters && <span className="rounded-full bg-cyan-500/30 px-1.5 text-[10px] text-cyan-100">on</span>}
            <ChevronDown className={`h-3 w-3 transition-transform ${showFilters ? 'rotate-180' : ''}`} />
          </button>
          <button
            type="submit"
            disabled={!queryInput.trim() || searchQuery.isPending}
            className="inline-flex items-center gap-1.5 rounded-md border border-cyan-500/30 bg-cyan-500/10 px-3 py-1.5 text-xs font-medium text-cyan-200 transition-colors hover:bg-cyan-500/20 disabled:opacity-50"
          >
            {searchQuery.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
            Search
          </button>
        </div>

        <AnimatePresence initial={false}>
          {showFilters && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.15 }}
              className="overflow-hidden"
            >
              <div className="space-y-2 rounded-md border border-lattice-border bg-lattice-void/40 p-3">
                <div>
                  <div className="mb-1 text-[10px] uppercase tracking-wider text-gray-400">Court</div>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => setCourt('')}
                      className={`rounded-full border px-2 py-0.5 text-[10px] transition-colors ${
                        court === ''
                          ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                          : 'border-lattice-border bg-lattice-elevated text-gray-400 hover:border-cyan-500/30'
                      }`}
                    >
                      All courts
                    </button>
                    {QUICK_COURTS.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setCourt(c.id)}
                        className={`rounded-full border px-2 py-0.5 text-[10px] transition-colors ${
                          court === c.id
                            ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                            : 'border-lattice-border bg-lattice-elevated text-gray-400 hover:border-cyan-500/30'
                        }`}
                      >
                        {c.label}
                      </button>
                    ))}
                    <input
                      type="text"
                      value={court}
                      onChange={(e) => setCourt(e.target.value)}
                      placeholder="other court id"
                      className="rounded-full border border-lattice-border bg-lattice-elevated px-2 py-0.5 text-[10px] text-white placeholder-gray-600 focus:border-cyan-500/40 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block text-[10px] uppercase tracking-wider text-gray-400">Filed after</label>
                    <input
                      type="date"
                      value={dateAfter}
                      onChange={(e) => setDateAfter(e.target.value)}
                      className="w-full rounded-md border border-lattice-border bg-lattice-void px-2 py-1 text-xs text-white focus:border-cyan-500/40 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[10px] uppercase tracking-wider text-gray-400">Filed before</label>
                    <input
                      type="date"
                      value={dateBefore}
                      onChange={(e) => setDateBefore(e.target.value)}
                      className="w-full rounded-md border border-lattice-border bg-lattice-void px-2 py-1 text-xs text-white focus:border-cyan-500/40 focus:outline-none"
                    />
                  </div>
                </div>

                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={() => { setCourt(''); setDateAfter(''); setDateBefore(''); }}
                    className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[10px] text-gray-400 transition-colors hover:bg-lattice-elevated hover:text-gray-200"
                  >
                    <X className="h-2.5 w-2.5" />
                    Clear filters
                  </button>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </form>

      {errorMsg && !result && (
        <div className="rounded-md border border-red-500/20 bg-red-500/5 px-3 py-2 text-xs text-red-300">
          {errorMsg}
        </div>
      )}

      {searchQuery.isPending && (
        <div className="space-y-2" aria-label="Searching CourtListener" aria-busy="true">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="rounded-lg border border-lattice-border bg-lattice-void/40 p-3 space-y-2">
              <Skeleton variant="line" width="55%" height="0.875rem" />
              <Skeleton variant="line" width="35%" height="0.65rem" />
              <Skeleton variant="line" lines={2} height="0.75rem" />
            </div>
          ))}
        </div>
      )}

      {!result && !searchQuery.isPending && !errorMsg && (
        <div className="rounded-md border border-dashed border-lattice-border bg-lattice-void/50 px-3 py-8 text-center text-xs text-gray-400">
          Search 9M+ federal and state court opinions via the CourtListener REST API.
          If case law is unavailable, this panel says so plainly instead of guessing.
          <br />
          <span className="text-gray-500">
            <strong className="text-gray-400">Keyword</strong> matches exact terms and boolean connectors;{' '}
            <strong className="text-violet-300/80">Semantic</strong> understands a plain-language description of the
            case even when it shares no words with the opinion.
          </span>
        </div>
      )}

      {result && result.results.length === 0 && (
        <div className="rounded-md border border-dashed border-amber-500/20 bg-amber-500/5 px-3 py-6 text-center text-xs text-amber-300">
          No opinions match — try broader terms, remove filters, or drop the date range.
        </div>
      )}

      {result && result.results.length > 0 && (
        <div className="space-y-2">
          {result.results.map((hit) => (
            <CaseResultCard
              key={hit.id}
              hit={hit}
              query={activeQuery || ''}
              clipped={clipped.has(hit.id)}
              onToggleClip={() => toggleClipped(hit.id)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function CaseResultCard({ hit, query, clipped, onToggleClip }: {
  hit: SearchHit;
  query: string;
  clipped: boolean;
  onToggleClip: () => void;
}) {
  const citations = useMemo(() => {
    if (Array.isArray(hit.citation)) return hit.citation;
    if (typeof hit.citation === 'string' && hit.citation) return [hit.citation];
    return [];
  }, [hit.citation]);

  const [citingOpen, setCitingOpen] = useState(false);

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.15 }}
      className="rounded-lg border border-lattice-border bg-lattice-void/40 p-3 transition-colors hover:border-cyan-500/30"
    >
      <div className="flex items-start gap-3">
        <BookOpen className="mt-0.5 h-3.5 w-3.5 shrink-0 text-cyan-400/80" />
        <div className="min-w-0 flex-1">
          {/* Line 1: case name + citations */}
          <div className="flex flex-wrap items-baseline gap-x-2">
            <h3 className="text-sm font-semibold text-white">{hit.caseName || 'Untitled opinion'}</h3>
            {citations.slice(0, 2).map((c, i) => (
              <span key={i} className="font-mono text-[11px] text-cyan-300/80">{c}</span>
            ))}
          </div>

          {/* Line 2: court · date · judge · docket · precedential status */}
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-gray-400">
            {hit.court && <span>{hit.court}</span>}
            {hit.dateFiled && (
              <span className="flex items-center gap-1 font-mono tabular-nums">
                <Calendar className="h-2.5 w-2.5" />
                {hit.dateFiled}
              </span>
            )}
            {hit.author && <span>by {hit.author}</span>}
            {hit.docketNumber && (
              <span className="font-mono tabular-nums">{hit.docketNumber}</span>
            )}
            {hit.precedentialStatus && (
              <span className={`rounded px-1.5 py-0.5 text-[9px] uppercase tracking-wider ${
                hit.precedentialStatus === 'Published'
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'bg-lattice-elevated text-gray-400'
              }`}>
                {hit.precedentialStatus}
              </span>
            )}
            {/* Only rendered when CourtListener actually returned a semantic score
                (semantic-mode searches) — never fabricated for keyword results. */}
            {hit.semanticScore != null && (
              <span
                className="inline-flex items-center gap-1 rounded bg-violet-500/15 px-1.5 py-0.5 text-[9px] uppercase tracking-wider text-violet-300"
                title="CourtListener semantic relevance score"
              >
                <Sparkles className="h-2.5 w-2.5" />
                <span className="font-mono tabular-nums">{Math.round(hit.semanticScore * 100)}%</span> match
              </span>
            )}
          </div>

          {/* Line 3: snippet with query-term highlight */}
          {hit.snippet && (
            <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-gray-300">
              <HighlightedSnippet text={hit.snippet} query={query} />
            </p>
          )}

          {/* Citing opinions — real CourtListener opinions-cited lookup */}
          <button
            type="button"
            onClick={() => setCitingOpen((v) => !v)}
            className="mt-1.5 inline-flex items-center gap-1 text-[10px] uppercase tracking-wider text-gray-500 transition-colors hover:text-cyan-300"
            aria-expanded={citingOpen}
          >
            <Network className="h-2.5 w-2.5" />
            Citing opinions
            <ChevronDown className={`h-2.5 w-2.5 transition-transform ${citingOpen ? 'rotate-180' : ''}`} />
          </button>
          <AnimatePresence initial={false}>
            {citingOpen && (
              <CitingOpinionsPanel opinionId={hit.id} caseName={hit.caseName} absoluteUrl={hit.absoluteUrl} />
            )}
          </AnimatePresence>
        </div>

        {/* Action cluster */}
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={onToggleClip}
            className={`flex h-7 w-7 items-center justify-center rounded-md transition-colors ${
              clipped
                ? 'bg-cyan-500/15 text-cyan-300'
                : 'text-gray-400 hover:bg-lattice-elevated hover:text-cyan-300'
            }`}
            title={clipped ? 'Clipped to folder' : 'Clip to folder'}
            aria-label={clipped ? 'Unclip' : 'Clip to folder'}
          >
            {clipped ? <BookmarkCheck className="h-3.5 w-3.5" /> : <Bookmark className="h-3.5 w-3.5" />}
          </button>
          <SaveAsDtuButton
            compact
            apiSource="courtlistener"
            apiUrl={`https://www.courtlistener.com/api/rest/v4/search/?q=${encodeURIComponent(query)}`}
            title={`${hit.caseName}${citations[0] ? ` · ${citations[0]}` : ''}`}
            content={[
              hit.caseName ? `Case: ${hit.caseName}` : '',
              citations.length > 0 ? `Citations: ${citations.join('; ')}` : '',
              hit.court ? `Court: ${hit.court}` : '',
              hit.dateFiled ? `Filed: ${hit.dateFiled}` : '',
              hit.author ? `Author: ${hit.author}` : '',
              hit.docketNumber ? `Docket: ${hit.docketNumber}` : '',
              hit.precedentialStatus ? `Precedential status: ${hit.precedentialStatus}` : '',
              '',
              hit.snippet ? `Snippet:\n${hit.snippet}` : '',
              '',
              hit.absoluteUrl ? `Full opinion: ${hit.absoluteUrl}` : '',
            ].filter(Boolean).join('\n')}
            extraTags={['legal', 'case-law', hit.courtId || 'court', 'opinion']}
            rawData={hit}
          />
          {hit.absoluteUrl && (
            <a
              href={hit.absoluteUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex h-7 w-7 items-center justify-center rounded-md text-gray-400 transition-colors hover:bg-lattice-elevated hover:text-gray-200"
              title="Open full opinion on CourtListener"
              aria-label="Open opinion"
            >
              <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </div>
      </div>
    </motion.div>
  );
}

// CitingOpinionsPanel — real citation-network diagram via the
// `law.citation-graph` macro (CourtListener's `opinions-cited` viewset),
// fetched in BOTH directions: what this opinion cites (real authority it
// relies on) and what cites this opinion (real influence it has had).
// Mounts only while its parent card's disclosure is open; fetches once on
// mount. Renders one of four honest states: loading / error / empty /
// populated — never a fabricated count or placeholder row while the real
// call is in flight or has failed. Rendered as a real in/out SVG diagram
// (CitationNetworkDiagram) rather than a flat list, matching the same
// in/out node-graph pattern used elsewhere in the app (e.g. the
// death-insurance InheritanceGraph).
function CitingOpinionsPanel({
  opinionId,
  caseName,
  absoluteUrl,
}: {
  opinionId: number;
  caseName: string;
  absoluteUrl: string | null;
}) {
  const citedByQuery = useMutation({
    mutationFn: async () =>
      callMacro<CitationGraphResult>('citation-graph', { opinionId, direction: 'citedBy', limit: 20 }),
  });
  const citesQuery = useMutation({
    mutationFn: async () =>
      callMacro<CitationGraphResult>('citation-graph', { opinionId, direction: 'cites', limit: 20 }),
  });
  const { mutate: fetchCitedBy } = citedByQuery;
  const { mutate: fetchCites } = citesQuery;
  // Fetch both directions exactly once when the panel mounts (i.e. when the
  // disclosure is first opened). Re-opening after a close remounts and
  // re-fetches — no stale citation list is cached across a real navigation.
  useEffect(() => { fetchCitedBy(); fetchCites(); }, [fetchCitedBy, fetchCites]);

  const pending = citedByQuery.isPending || citesQuery.isPending;
  // Surface either failure honestly rather than only the first-checked one.
  const failure = (!citedByQuery.isPending && citedByQuery.data && !citedByQuery.data.ok && citedByQuery.data.error)
    || (!citesQuery.isPending && citesQuery.data && !citesQuery.data.ok && citesQuery.data.error)
    || null;
  const citedByResult = citedByQuery.data?.ok ? citedByQuery.data.result : null;
  const citesResult = citesQuery.data?.ok ? citesQuery.data.result : null;
  const bothEmpty = !pending && !failure
    && (citedByResult?.citations.length ?? 0) === 0
    && (citesResult?.citations.length ?? 0) === 0;

  return (
    <motion.div
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: 'auto', opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      transition={{ duration: 0.15 }}
      className="overflow-hidden"
    >
      <div
        className="mt-1.5 rounded-md border border-lattice-border bg-lattice-void/60 p-2"
        aria-label="Citing opinions"
      >
        {pending && (
          <div className="space-y-1 py-0.5" aria-label="Loading citation network" aria-busy="true">
            <Skeleton variant="line" width="70%" height="0.7rem" />
            <Skeleton variant="line" width="50%" height="0.7rem" />
          </div>
        )}

        {!pending && failure && (
          <div className="py-1 text-[11px] text-red-300">{failure}</div>
        )}

        {!pending && !failure && bothEmpty && (
          <div className="py-1 text-[11px] text-gray-500">
            No citation links found on CourtListener for this opinion (neither cites nor cited by).
          </div>
        )}

        {!pending && !failure && !bothEmpty && (
          <CitationNetworkDiagram
            centerLabel={caseName || `Opinion #${opinionId}`}
            centerUrl={absoluteUrl}
            // The backend edge carries direction-specific citingOpinionUrl/
            // citedOpinionUrl fields (raw CourtListener resource URLs, not
            // nested case-name objects — see the citation-graph macro's own
            // header comment). Map each to the "other opinion" URL the
            // diagram actually needs, per which side of the edge is "us"
            // for that direction.
            cites={(citesResult?.citations ?? []).map((c) => ({
              id: c.id, otherOpinionId: c.otherOpinionId, depth: c.depth, otherOpinionUrl: c.citedOpinionUrl,
            }))}
            citedBy={(citedByResult?.citations ?? []).map((c) => ({
              id: c.id, otherOpinionId: c.otherOpinionId, depth: c.depth, otherOpinionUrl: c.citingOpinionUrl,
            }))}
            citesTotalHits={citesResult?.totalHits ?? 0}
            citedByTotalHits={citedByResult?.totalHits ?? 0}
          />
        )}
      </div>
    </motion.div>
  );
}

// Simple query-term highlight — splits on each whitespace-delim token in the
// query and wraps occurrences in <mark> with cyan tint. Case-insensitive.
function HighlightedSnippet({ text, query }: { text: string; query: string }) {
  const terms = useMemo(
    () => query.split(/\s+/).map((t) => t.trim().replace(/^["']|["']$/g, '')).filter((t) => t.length >= 3),
    [query]
  );
  if (terms.length === 0) return <>{text}</>;
  const re = new RegExp(`(${terms.map(escapeRegex).join('|')})`, 'gi');
  const parts = text.split(re);
  return (
    <>
      {parts.map((part, i) => (
        re.test(part)
          ? <mark key={i} className="rounded-sm bg-cyan-500/20 px-0.5 text-cyan-200">{part}</mark>
          : <span key={i}>{part}</span>
      ))}
    </>
  );
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
