'use client';

/**
 * Full-text search over quick pages and manuscript scenes (CW-002). Every
 * result is the server's: `creative-writing.search` is owner-scoped, so this
 * box can only ever list the signed-in writer's own text.
 */

import { useEffect, useState } from 'react';
import { lensRun } from '@/lib/api/client';
import { splitAround } from './pageMeta';

export interface SearchHit {
  kind: 'page' | 'scene';
  id: string;
  projectId: string;
  projectTitle: string;
  title: string;
  matchIn: 'text' | 'title' | 'synopsis';
  snippet: string;
  wordCount: number;
}
interface SearchResult { query: string; results: SearchHit[]; count: number; total: number; truncated: boolean }

export function WritingSearch({ onOpen }: { onOpen: (hit: SearchHit) => void }) {
  const [q, setQ] = useState('');
  const [state, setState] = useState<{ kind: 'idle' } | { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'done'; res: SearchResult }>({ kind: 'idle' });

  useEffect(() => {
    const query = q.trim();
    if (!query) { setState({ kind: 'idle' }); return undefined; }
    let cancelled = false;
    setState({ kind: 'loading' });
    const t = setTimeout(() => {
      lensRun<SearchResult>('creative-writing', 'search', { query }).then((r) => {
        if (cancelled) return;
        if (!r.data?.ok || !r.data.result) { setState({ kind: 'error', message: r.data?.error || 'Search failed.' }); return; }
        setState({ kind: 'done', res: r.data.result });
      }).catch((err) => {
        if (!cancelled) setState({ kind: 'error', message: err instanceof Error ? err.message : 'Search failed.' });
      });
    }, 220);
    return () => { cancelled = true; clearTimeout(t); };
  }, [q]);

  const open = (hit: SearchHit) => { setQ(''); onOpen(hit); };

  return (
    <div className="gl-search" role="search">
      <input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape') setQ(''); }}
        placeholder="Search your pages and scenes"
        aria-label="Search your pages and scenes"
        data-testid="writing-search-input"
        className="gl-input"
      />
      {state.kind !== 'idle' ? (
        <ul className="gl-results" data-testid="writing-search-results" aria-label="Search results">
          {state.kind === 'loading' ? <li className="gl-mono" style={{ padding: 8 }} role="status">Searching…</li> : null}
          {state.kind === 'error' ? <li role="alert" style={{ padding: 8, color: 'var(--gl-bad)' }}>{state.message}</li> : null}
          {state.kind === 'done' && state.res.results.length === 0 ? (
            <li className="gl-mono" style={{ padding: 8 }}>Nothing matches &ldquo;{state.res.query}&rdquo;.</li>
          ) : null}
          {state.kind === 'done' ? state.res.results.map((hit) => {
            const [pre, mid, post] = splitAround(hit.snippet, state.res.query);
            return (
              <li key={`${hit.kind}-${hit.id}`}>
                <button type="button" className="gl-result" data-testid={`search-hit-${hit.id}`} onClick={() => open(hit)}>
                  <span style={{ fontWeight: 600 }}>{hit.title}</span>{' '}
                  <span className="gl-mono">{hit.kind === 'scene' ? `scene in ${hit.projectTitle}` : 'quick page'} · {hit.wordCount} words</span>
                  <br />
                  <span className="gl-prose" style={{ fontSize: 15, lineHeight: 1.4 }}>{pre}{mid ? <mark>{mid}</mark> : null}{post}</span>
                </button>
              </li>
            );
          }) : null}
          {state.kind === 'done' && state.res.truncated ? (
            <li className="gl-mono" style={{ padding: 8 }}>Showing {state.res.count} of {state.res.total}. Narrow the search to see the rest.</li>
          ) : null}
        </ul>
      ) : null}
    </div>
  );
}
