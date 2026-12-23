'use client';

/** One search over the paper databases. Results sit in the centre, each with Add to library. */

import { useState } from 'react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { BookPlus, ExternalLink } from 'lucide-react';
import { LensEmpty, LensError, LensLoading, SourcedNumber } from '@/components/lens-kit';
import { sourced } from '@/lib/lens-kit/sourced';
import { call, checkSource, keys, looksLikeIdentifier, lookupError, putSource, shortAuthors, type SearchPage, type SearchSource, type Source, type Work } from './data';

export interface Filters { source: SearchSource; sort: 'relevance' | 'citations' | 'newest'; type: string; yearFrom: string; yearTo: string; openAccess: boolean }
export const NO_FILTERS: Filters = { source: 'openalex', sort: 'relevance', type: '', yearFrom: '', yearTo: '', openAccess: false };
const TYPES = [['article', 'Articles'], ['preprint', 'Preprints'], ['review', 'Reviews'], ['book', 'Books'], ['chapter', 'Chapters'], ['thesis', 'Theses'], ['dataset', 'Datasets']] as const;
const NAMES: Record<string, string> = { openalex: 'OpenAlex', crossref: 'Crossref', arxiv: 'arXiv' };
const IGNORED: Record<string, string> = { openAccess: 'free to read', type: 'kind', sort: 'most cited' };
const year = (v: string) => (/^\d{4}$/.test(v) ? v : '');

/** A pasted DOI or arXiv link is looked up directly and shown as the only result. */
async function lookUp(identifier: string): Promise<SearchPage> {
  const r = await call<{ work: Work }>('academic-resolve-import', { identifier, preview: true });
  if (!r.ok || !r.result) throw new Error(lookupError(r.error));
  return { query: identifier, source: 'openalex', sourceName: '', page: 1, total: 1, ignored: [], note: null, hasMore: false, results: [r.result.work] };
}

function Result({ work, sourceName, readAt, onOpen }: { work: Work; sourceName: string; readAt: string; onOpen: (id: string) => void }) {
  const qc = useQueryClient();
  const [mine, setMine] = useState<string | null>(work.libraryId || null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [whole, setWhole] = useState(false);
  const add = async () => {
    setBusy(true); setError(null);
    const r = await call<{ reference: Source }>('academic-import', { work });
    setBusy(false);
    if (!r.ok || !r.result) { setError(r.error || 'That wasn’t added. Try again.'); return; }
    putSource(qc, r.result.reference); setMine(r.result.reference.id);
    if (!r.result.reference.check) void checkSource(qc, r.result.reference.id); // the "?" inks itself if the source agrees
  };
  const facts = [shortAuthors(work.authors, 3), work.year, work.venue].filter(Boolean).join(' · ');
  return (
    <li className="rs-result">
      <h3>{work.title}</h3>
      <p className="rs-meta">{facts}{typeof work.citationCount === 'number' && work.citationCount > 0 ? <> · cited by <SourcedNumber n={sourced({ value: work.citationCount, style: 'integer', label: 'citations', source: { kind: 'feed', name: sourceName, at: readAt }, uncertainty: { kind: 'unknown', reason: 'each database counts only the citations it knows about' } })} /></> : null}</p>
      {work.abstract ? (
        <p className={whole ? 'rs-abstract' : 'rs-abstract rs-clip'}>{work.abstract}</p>
      ) : null}
      <div className="rs-row">
        {mine ? <button type="button" className="rs-btn" onClick={() => onOpen(mine)}>Open in your library</button>
          : <button type="button" className="rs-btn rs-main" disabled={busy} onClick={() => void add()}><BookPlus aria-hidden="true" /> {busy ? 'Adding' : 'Add to library'}</button>}
        {work.abstract && work.abstract.length > 260 ? <button type="button" className="rs-quiet" aria-expanded={whole} onClick={() => setWhole((v) => !v)}>{whole ? 'Show less' : 'Read the abstract'}</button> : null}
        {work.openAccessUrl ? <a className="rs-quiet" href={work.openAccessUrl} target="_blank" rel="noopener noreferrer">Free copy <ExternalLink aria-hidden="true" /></a> : null}
      </div>
      {error ? <p role="alert" className="rs-bad">{error}</p> : null}
    </li>
  );
}

interface Props { query: string; filters: Filters; onFilters: (f: Filters) => void; onOpen: (id: string) => void; onStartNote: (topic: string) => void; onClose: () => void }

export function SearchPane({ query, filters, onFilters, onOpen, onStartNote, onClose }: Props) {
  const direct = looksLikeIdentifier(query);
  const live = { ...filters, yearFrom: year(filters.yearFrom), yearTo: year(filters.yearTo) };
  const q = useInfiniteQuery({
    queryKey: ['research', 'search', query, live],
    initialPageParam: { page: 1, source: live.source },
    queryFn: async ({ pageParam }) => {
      if (direct) return lookUp(query);
      const r = await call<SearchPage>('works-search', { query, ...live, page: pageParam.page, source: pageParam.source });
      if (!r.ok || !r.result) throw new Error(r.error || 'The search didn’t finish.');
      return r.result;
    },
    getNextPageParam: (last) => (last.hasMore ? { page: last.page + 1, source: last.source } : undefined),
    retry: false, staleTime: 5 * 60_000,
  });
  const set = (p: Partial<Filters>) => onFilters({ ...filters, ...p });
  const first = q.data?.pages[0];
  const seen = new Set<string>();
  const works = (q.data?.pages || []).flatMap((p) => p.results).filter((w) => { const k = w.id || w.doi || w.title; if (seen.has(k)) return false; seen.add(k); return true; });
  const readAt = new Date(q.dataUpdatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const skipped = (first?.ignored || []).map((i) => IGNORED[i]).filter(Boolean);
  return (
    <section className="rs-search" aria-labelledby="rs-found">
      <div className="rs-bar">
        <h2 id="rs-found" className="rs-bar-title">{direct ? 'That paper' : <>Papers on &ldquo;{query}&rdquo;</>}</h2>
        <div className="rs-tools">
          <button type="button" className="rs-quiet" onClick={() => onStartNote(query)}>Start a note on this</button>
          <button type="button" className="rs-quiet" onClick={onClose}>Close search</button>
        </div>
      </div>
      {direct ? null : (
        <div className="rs-filters" role="group" aria-label="Narrow the results">
          <select aria-label="Search in" value={filters.source} onChange={(e) => set({ source: e.target.value as SearchSource })}><option value="openalex">All fields (OpenAlex)</option><option value="crossref">Published work (Crossref)</option><option value="arxiv">Preprints (arXiv)</option></select>
          <select aria-label="Order" value={filters.sort} onChange={(e) => set({ sort: e.target.value as Filters['sort'] })}><option value="relevance">Best match</option><option value="citations">Most cited</option><option value="newest">Newest</option></select>
          <select aria-label="Kind" value={filters.type} onChange={(e) => set({ type: e.target.value })}><option value="">Any kind</option>{TYPES.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>
          <span className="rs-years"><input aria-label="From year" inputMode="numeric" maxLength={4} placeholder="From" value={filters.yearFrom} onChange={(e) => set({ yearFrom: e.target.value })} /> to <input aria-label="To year" inputMode="numeric" maxLength={4} placeholder="Year" value={filters.yearTo} onChange={(e) => set({ yearTo: e.target.value })} /></span>
          <label className="rs-tickbox"><input type="checkbox" checked={filters.openAccess} onChange={(e) => set({ openAccess: e.target.checked })} /> Free to read</label>
        </div>
      )}
      {first?.note ? <p role="status" className="rs-alert">{first.note}</p> : null}
      {skipped.length ? <p role="status" className="rs-alert">{first?.sourceName} can&rsquo;t filter by {skipped.join(' or ')}, so that filter is off.</p> : null}
      {q.isPending ? <LensLoading label="Searching" rows={6} /> : null}
      {q.isError ? <LensError title="The search didn’t work" error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} /> : null}
      {q.isSuccess && !works.length ? <LensEmpty title="No papers found" why={query.split(' ').length > 6 ? 'Try fewer words. The search matches words, it doesn’t answer questions.' : 'Try other words, or take a filter off.'} /> : null}
      {works.length ? (
        <>
          {!direct && first?.total ? <p className="rs-meta rs-count">{first.total > 25 ? 'About ' : ''}<SourcedNumber n={sourced({ value: first.total, style: 'integer', label: 'papers', source: { kind: 'feed', name: first.sourceName, at: readAt }, uncertainty: { kind: 'unknown', reason: 'the database gives an estimate' } })} /> {first.total === 1 ? 'paper' : 'papers'}</p> : null}
          <ul className="rs-list">{works.map((w) => <Result key={w.id || w.doi || w.title} work={w} sourceName={NAMES[w.source] || first?.sourceName || w.source} readAt={readAt} onOpen={onOpen} />)}</ul>
          {q.hasNextPage ? <button type="button" className="rs-btn" disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>{q.isFetchingNextPage ? 'Loading' : 'Show more'}</button> : null}
        </>
      ) : null}
    </section>
  );
}

export const refreshLibrary = (qc: ReturnType<typeof useQueryClient>) => Promise.all([keys.sources, keys.collections].map((queryKey) => qc.invalidateQueries({ queryKey })));
