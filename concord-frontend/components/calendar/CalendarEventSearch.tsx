'use client';

/**
 * CalendarEventSearch — find an event anywhere in your calendar, not just the
 * range on screen (FIX-calendar-009). Searches title, description and location
 * through calendar.events-search; picking a result jumps the grid to its day.
 */

import { useEffect, useId, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { lensRun } from '@/lib/api/client';

type Hit = { id: string; title: string; start: string; allDay: boolean; location: string | null; recurring: boolean };

export function CalendarEventSearch({ onPick }: { onPick: (date: Date) => void }) {
  const id = useId();
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    const query = q.trim();
    if (!query) return; // cleared in change(), not here: no setState inside the effect body
    const mine = ++seq.current;
    const t = setTimeout(async () => {
      setBusy(true);
      try {
        const res = await lensRun<{ events: Hit[]; total: number }>('calendar', 'events-search', { query });
        if (mine !== seq.current) return; // a newer query is in flight
        const body = res.data;
        if (!body?.ok) { setError(body?.message || body?.error || 'Search failed'); setHits([]); return; }
        setError(null);
        setHits(body?.result?.events ?? []);
        setTotal(body?.result?.total ?? 0);
      } catch (e) {
        if (mine === seq.current) { setError(e instanceof Error ? e.message : 'Search failed'); setHits([]); }
      } finally {
        if (mine === seq.current) setBusy(false);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  const change = (v: string) => {
    setQ(v);
    if (!v.trim()) { seq.current++; setHits(null); setError(null); setBusy(false); }
  };

  const fmt = (h: Hit) => new Date(h.start).toLocaleString('en-US', h.allDay ? { month: 'short', day: 'numeric', year: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });

  return (
    <div className="relative">
      <label htmlFor={`${id}-q`} className="sr-only">Search events</label>
      <div className="flex items-center gap-1.5 rounded-md border px-2" style={{ borderColor: 'var(--alm-lines)' }}>
        <Search className="h-3.5 w-3.5 text-lattice-muted" aria-hidden />
        <input
          id={`${id}-q`}
          type="search"
          value={q}
          onChange={(e) => change(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Escape') change(''); }}
          placeholder="Search events"
          className="w-36 bg-transparent py-1 text-[13px] text-zinc-100 placeholder:text-lattice-muted focus:outline-none sm:w-48"
          aria-controls={`${id}-results`}
        />
      </div>
      {hits !== null && (
        <div id={`${id}-results`} role="region" aria-label="Event search results" className="absolute right-0 z-30 mt-1 w-[min(18rem,calc(100vw-2rem))] rounded-lg border p-1 shadow-xl" style={{ background: 'var(--alm-surface)', borderColor: 'var(--alm-lines)' }}>
          {busy && hits.length === 0 ? <p className="px-2 py-1.5 text-[12px] text-lattice-muted">Searching…</p>
            : error ? <p role="alert" className="px-2 py-1.5 text-[12px] text-red-300">{error}</p>
            : hits.length === 0 ? <p className="px-2 py-1.5 text-[12px] text-lattice-muted">No events match “{q.trim()}”.</p>
            : (
              <ul className="max-h-72 overflow-y-auto">
                {hits.map((h) => (
                  <li key={h.id}>
                    <button type="button" onClick={() => { onPick(new Date(h.start)); change(''); }} className="w-full rounded px-2 py-1.5 text-left hover:bg-white/[0.06]">
                      <span className="block truncate text-[13px] text-zinc-100">{h.title}</span>
                      <span className="block truncate text-[11px] text-lattice-muted">{fmt(h)}{h.recurring ? ' · repeats' : ''}{h.location ? ` · ${h.location}` : ''}</span>
                    </button>
                  </li>
                ))}
                {total > hits.length && <li className="px-2 py-1 text-[11px] text-lattice-muted">Showing {hits.length} of {total}; type more to narrow it.</li>}
              </ul>
            )}
        </div>
      )}
    </div>
  );
}
