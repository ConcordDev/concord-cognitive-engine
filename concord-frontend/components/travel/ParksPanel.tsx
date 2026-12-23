'use client';

/**
 * ParksPanel — US National Parks Service parks by state. REAL_FREE;
 * requires NPS_API_KEY env var.
 *
 * Phase 11 (Item 9). Empty/missing-key/error states are honest.
 */

import { useState, useEffect, useCallback } from 'react';
import { Trees, RefreshCw, AlertTriangle, KeyRound, ExternalLink } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { cn } from '@/lib/utils';
import { parksView, type ParksEnvelope } from './reference-panels';

const STATES = ['AK','AL','AR','AZ','CA','CO','CT','DC','DE','FL','GA','HI','IA','ID','IL','IN','KS','KY','LA','MA','MD','ME','MI','MN','MO','MS','MT','NC','ND','NE','NH','NJ','NM','NV','NY','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VA','VT','WA','WI','WV','WY'];

async function runMacro(input: Record<string, unknown>) {
  try { const r = await lensRun({ domain: 'travel', name: 'live_nps_parks', input }); return (r?.data ?? null) as ParksEnvelope | null; }
  catch { return null; }
}

export interface ParksPanelProps { className?: string; }

export function ParksPanel({ className }: ParksPanelProps) {
  const [state, setState] = useState('CA');
  const [data, setData] = useState<ParksEnvelope | null>(null);
  const [loading, setLoading] = useState(true);

  const fetchData = useCallback(async (s: string) => {
    setLoading(true);
    const r = await runMacro({ stateCode: s, limit: 10 });
    setData(r);
    setLoading(false);
  }, []);

  useEffect(() => { void fetchData(state); }, [fetchData, state]);

  const view = loading && !data ? null : parksView(data);

  return (
    <section className={cn('rounded-lg border border-zinc-800 bg-zinc-950/80 overflow-hidden', className)}>
      <header className="flex items-center gap-2 px-3 py-2 border-b border-zinc-800/80 bg-zinc-900/40">
        <Trees className="w-4 h-4 text-emerald-300" aria-hidden="true" />
        <h2 className="text-sm font-medium text-zinc-100 flex-1">National Parks · {state}{view?.kind === 'list' && view.total ? ` (${view.total})` : ''}</h2>
        <span className="text-[10px] text-emerald-400 font-mono">REAL data</span>
        <button type="button" onClick={() => void fetchData(state)} disabled={loading} className="p-1 text-zinc-400 hover:text-zinc-200" aria-label="Refresh">
          <RefreshCw className={cn('w-3.5 h-3.5', loading && 'animate-spin')} />
        </button>
      </header>

      <div className="px-3 py-2 border-b border-zinc-800/40">
        <select aria-label="State" value={state} onChange={(e) => setState(e.target.value)} className="min-h-11 text-xs bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-zinc-100 w-full">
          {STATES.map(s => <option key={s} value={s}>{s}</option>)}
        </select>
      </div>

      {view && view.kind === 'missing_key' && (
        <div className="px-3 py-4 text-xs space-y-2 bg-amber-500/5 border-y border-amber-500/20">
          <div className="flex items-center gap-1.5 text-amber-300"><KeyRound className="w-3.5 h-3.5" /> <span className="font-medium">Not switched on yet</span></div>
          <p className="text-zinc-300">The park list isn&apos;t switched on for this site yet. You can browse every park at <a href="https://www.nps.gov/findapark/index.htm" target="_blank" rel="noreferrer" className="text-emerald-300 underline hover:text-emerald-200">nps.gov</a>.</p>
          {view.signupUrl && <a href={view.signupUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-emerald-300 hover:text-emerald-200"><ExternalLink className="w-3 h-3" /> Run this site? Add a free key ({view.envVar})</a>}
        </div>
      )}

      {view && view.kind === 'error' && (
        <div className="px-3 py-3 text-xs text-rose-300/80"><AlertTriangle className="inline w-3.5 h-3.5 mr-1" /> {view.message}</div>
      )}

      {view && view.kind === 'empty' && !loading && (
        <div className="px-3 py-6 text-xs text-zinc-400 italic text-center">No parks listed for that state.</div>
      )}

      {view && view.kind === 'list' && (
        <ul className="px-3 py-2 space-y-2 max-h-80 overflow-y-auto">
          {view.parks.map(p => (
            <li key={p.parkCode} className="flex gap-2">
              {p.imageUrl && (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img src={p.imageUrl} alt="" className="w-14 h-14 object-cover rounded border border-zinc-800 flex-shrink-0" loading="lazy" />
              )}
              <div className="min-w-0 flex-1">
                <a href={p.url} target="_blank" rel="noreferrer" className="text-xs font-medium text-zinc-100 hover:text-emerald-300 line-clamp-1">{p.name}</a>
                <div className="text-[10px] text-zinc-400">{p.designation}</div>
                <p className="text-[11px] text-zinc-400 line-clamp-2">{p.description}</p>
              </div>
            </li>
          ))}
        </ul>
      )}

      <footer className="px-3 py-1.5 text-[10px] text-zinc-400 border-t border-zinc-800/40">
        Source: National Park Service · developer.nps.gov
      </footer>
    </section>
  );
}

export default ParksPanel;
