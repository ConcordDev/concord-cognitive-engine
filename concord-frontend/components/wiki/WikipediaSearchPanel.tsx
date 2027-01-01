'use client';

/**
 * WikipediaSearchPanel — real Wikipedia REST API search with page-
 * summary inline previews. Drop-in for any lens whose backend
 * registered live_wiki_search.
 *
 * Phase 4 (fourth wave) of the UX completeness sprint. No API key.
 */

import { useState, useCallback, useRef } from 'react';
import { Globe2, RefreshCw, AlertTriangle, ExternalLink, Search } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { cn } from '@/lib/utils';

interface WikiResult {
  title: string;
  description: string | null;
  extract: string | null;
  thumbnail: string | null;
  url: string | null;
  type: string | null;
  lang: string;
}

async function runMacro<T>(domain: string, name: string, input: Record<string, unknown>): Promise<{ data: T | null; error: string | null }> {
  try {
    const r = await lensRun({ domain, name, input });
    // Go through lensRun like the sibling research panels: it unwraps
    // the { ok, result } envelope, so the handler's return value rides
    // at data.result and a refusal's reason at data.error. Posting raw
    // and reading the handler's fields (results) off the envelope
    // rendered every successful search as "No Wikipedia matches."
    return { data: (r?.data?.result ?? null) as T | null, error: r?.data?.error ?? null };
  } catch {
    return { data: null, error: null };
  }
}

export interface WikipediaSearchPanelProps {
  domain: string;
  title?: string;
  initialQuery?: string;
  className?: string;
}

export function WikipediaSearchPanel({ domain, title, initialQuery = '', className }: WikipediaSearchPanelProps) {
  const [query, setQuery] = useState(initialQuery);
  const [results, setResults] = useState<WikiResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const fetchData = useCallback(async (q: string) => {
    if (!q.trim()) {
      setResults([]); return;
    }
    setLoading(true);
    setError(null);
    const { data: r, error: runError } = await runMacro<{ ok: boolean; results?: WikiResult[]; fetchedAt?: number; reason?: string }>(
      domain, 'live_wiki_search', { query: q, limit: 10 },
    );
    if (r?.ok) {
      setResults(r.results || []);
      setUpdatedAt(r.fetchedAt || Math.floor(Date.now() / 1000));
    } else setError(r?.reason || runError || 'fetch_failed');
    setLoading(false);
  }, [domain]);

  const searchId = `wiki-search-${domain}`;

  const onQueryChange = (next: string) => {
    setQuery(next);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => void fetchData(next), 600);
  };

  return (
    <section className={cn('rounded-lg border border-zinc-800 bg-zinc-950/80 overflow-hidden', className)}>
      <header className="flex items-center gap-2 px-3 py-2 border-b border-zinc-800/80 bg-zinc-900/40">
        <Globe2 className="w-4 h-4 text-blue-300" aria-hidden="true" />
        {/* FIX-desert-003: this was an h3 — the first heading after the
            lens h1, so every lens using this panel skipped h2. It is a
            top-level section heading directly under the lens title. */}
        <h2 className="text-sm font-medium text-zinc-100 flex-1">
          {title || `Wikipedia · ${domain}`}
        </h2>
        <span className="text-[10px] text-emerald-400 font-mono">Live source</span>
        {/* FIX-desert-003: the refresh control was a 24px icon button —
            below the 40px touch target. */}
        <button
          type="button"
          onClick={() => void fetchData(query)}
          disabled={loading || !query.trim()}
          className="min-h-11 min-w-11 p-1 text-zinc-400 hover:text-zinc-200 transition-colors disabled:opacity-40"
          aria-label="Refresh"
        >
          <RefreshCw className={cn('w-3.5 h-3.5', loading && 'animate-spin')} />
        </button>
      </header>

      <div className="px-3 py-2 border-b border-zinc-800/40">
        <label htmlFor={searchId} className="block text-[11px] text-zinc-400 mb-1">
          Search Wikipedia
        </label>
        <div className="relative">
          <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-zinc-400" aria-hidden="true" />
          <input
            id={searchId}
            type="search"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder="Search Wikipedia…"
            aria-label="Search Wikipedia"
            className="min-h-11 w-full pl-8 pr-3 py-1.5 text-xs bg-zinc-900 border border-zinc-700 rounded text-zinc-100 placeholder-zinc-500 focus:outline-none focus:ring-1 focus:ring-blue-500/40"
          />
        </div>
      </div>

      {error && (
        <div className="px-3 py-3 text-xs text-rose-300/80">
          <AlertTriangle className="inline w-3.5 h-3.5 mr-1" /> Wikipedia unreachable ({error})
        </div>
      )}

      {!error && !loading && results.length === 0 && query.trim() && (
        <div className="px-3 py-6 text-xs text-zinc-400 italic text-center">No Wikipedia matches.</div>
      )}

      {!error && !query.trim() && (
        <div className="px-3 py-6 text-xs text-zinc-400 italic text-center">Type a topic to search Wikipedia.</div>
      )}

      {results.length > 0 && (
        <ul className="divide-y divide-zinc-800/40 max-h-[600px] overflow-y-auto">
          {results.map((r) => (
            <li key={`${r.title}-${r.lang}`} className="px-3 py-2.5 text-xs">
              <div className="flex items-start gap-3">
                {r.thumbnail && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={r.thumbnail} alt="" className="w-12 h-12 rounded object-cover shrink-0" />
                )}
                <div className="flex-1 min-w-0">
                  <a
                    href={r.url || '#'}
                    target="_blank" rel="noopener noreferrer"
                    className="min-h-11 text-zinc-200 font-medium hover:text-blue-300 leading-snug flex items-center gap-1"
                  >
                    {r.title}
                    {r.url && <ExternalLink className="w-3 h-3 text-zinc-400 shrink-0" />}
                  </a>
                  {r.description && (
                    <div className="text-[10px] text-zinc-400 mt-0.5 italic">{r.description}</div>
                  )}
                  {r.extract && (
                    <p className="text-[11px] text-zinc-400 mt-1 line-clamp-3">{r.extract}</p>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      <footer className="px-3 py-1.5 text-[10px] text-zinc-400 border-t border-zinc-800/40">
        Source: Wikipedia · {updatedAt && new Date(updatedAt * 1000).toLocaleTimeString()}
      </footer>
    </section>
  );
}

export default WikipediaSearchPanel;
