'use client';

/**
 * LensFeedButton — pulls a lens's real external data feed (free legal
 * API) and ingests each item as a visible DTU via the domain's `feed`
 * macro. The created DTUs surface in Recent, cross-lens discovery and
 * the feed lens.
 */

import { useState } from 'react';
import { Rss, Loader2, Check } from 'lucide-react';
import { lensRun } from '@/lib/api/client';

interface FeedResult { ingested: number; skipped: number; source: string; dtuIds: string[] }

/**
 * `compact` renders an inline header button (result/error in its tooltip and a
 * small status line) instead of the full-width banner card.
 */
export function LensFeedButton({ domain, label, compact = false, errorText }: { domain: string; label?: string; compact?: boolean; errorText?: string }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<FeedResult | null>(null);
  const [err, setErr] = useState('');

  async function pull() {
    setBusy(true); setErr(''); setResult(null);
    const r = await lensRun(domain, 'feed', {});
    if (r.data?.ok) setResult(r.data.result as FeedResult);
    else setErr(r.data?.error || 'Feed unavailable.');
    setBusy(false);
  }

  if (compact) {
    const status = err
      ? err
      : result
        ? `Saved ${result.ingested} new item${result.ingested === 1 ? '' : 's'} from ${result.source} to your library${result.skipped > 0 ? ` · ${result.skipped} already there` : ''}`
        : 'Get real items from a free public source and save them to your library';
    return (
      <span className="inline-flex items-center gap-1.5">
        <button
          onClick={pull}
          disabled={busy}
          title={status}
          className="inline-flex items-center gap-1.5 rounded-md border border-white/10 px-2.5 py-1 text-[12px] text-zinc-300 hover:border-white/20 hover:text-white disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Rss className="h-3.5 w-3.5 text-emerald-400" />}
          {label || 'Get latest'}
        </button>
        {(result || err) && (
          <span className={`text-[11px] ${err ? 'text-rose-400' : 'text-emerald-300'}`} role="status">
            {err ? 'Feed unavailable' : `+${result!.ingested}`}
          </span>
        )}
      </span>
    );
  }

  return (
    <div className="rounded-xl border border-emerald-900/40 bg-emerald-950/15 p-3">
      <div className="flex items-center gap-2">
        <Rss className="w-4 h-4 text-emerald-400" />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-bold text-zinc-100">{label || 'Latest from public sources'}</p>
          <p className="text-[10px] text-zinc-400">Gets real items from a free public source and saves them to your library.</p>
        </div>
        <button onClick={pull} disabled={busy}
          className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white disabled:opacity-50 inline-flex items-center gap-1">
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Rss className="w-3.5 h-3.5" />}
          Get latest
        </button>
      </div>
      {result && (
        <p className="mt-2 text-[11px] text-emerald-300 inline-flex items-center gap-1">
          <Check className="w-3 h-3" />
          Saved {result.ingested} new item{result.ingested === 1 ? '' : 's'} from {result.source} to your library
          {result.skipped > 0 && <span className="text-zinc-400"> · {result.skipped} already there</span>}
        </p>
      )}
      {err && <p className="mt-2 text-[11px] text-rose-400">{errorText || err}</p>}
    </div>
  );
}
