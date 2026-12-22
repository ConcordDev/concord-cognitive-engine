'use client';

/**
 * FIX-board-010: the BoardGameGeek hot list. The server macro board.live_hot
 * already fetches BGG server-side and returns { ok:false, reason:
 * "upstream_unavailable" } on any upstream failure — this panel is the view
 * that was never mounted. On success it lists the ranked games with a LIVE
 * badge; when the upstream is down it says so honestly, with a Retry, and
 * shows no LIVE badge and no game rows — never a live-looking empty state.
 */
import { useCallback, useEffect, useState } from 'react';
import { bx } from './wx';

interface BggGame { id: string; rank: number; name: string; yearPublished?: string; thumbnail?: string }

export function BggPanel() {
  const [games, setGames] = useState<BggGame[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true); setErr(null);
    const r = await bx<{ ok: boolean; games?: BggGame[]; reason?: string }>('live_hot');
    setLoading(false);
    if (!r.ok || !r.result!.ok || !r.result!.games) {
      setErr('BoardGameGeek is unreachable right now.');
      return;
    }
    setGames(r.result!.games);
  }, []);
  useEffect(() => { void load(); }, [load]);

  return (
    <div className="cw-panel m-4 max-w-2xl p-5" data-testid="cw-bgg">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="cw-marker text-[28px] leading-none">BoardGameGeek — Hot right now</h2>
        {games && <span className="rounded bg-[var(--cw-good)] px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-white">Live</span>}
        <button type="button" className="cw-btn ml-auto" onClick={() => void load()} disabled={loading}>Refresh</button>
      </div>
      {loading && <p className="mt-3 text-[14px]" role="status">Loading the hot list…</p>}
      {!loading && err && (
        <p className="cw-error mt-3" role="alert">{err} <button type="button" className="cw-btn ml-2" onClick={() => void load()}>Retry</button></p>
      )}
      {!loading && games && (
        <ol className="mt-3 space-y-2">
          {games.map((g) => (
            <li key={g.id} className="flex items-center gap-3 text-[14px]" data-testid="cw-bgg-game">
              <span className="cw-mono w-6 shrink-0 text-right font-bold">{g.rank}</span>
              {g.thumbnail && <img src={g.thumbnail} alt="" className="h-10 w-10 shrink-0 rounded object-cover" />}
              <span className="min-w-0 truncate"><b>{g.name}</b>{g.yearPublished ? <span className="text-[var(--cw-muted)]"> ({g.yearPublished})</span> : null}</span>
            </li>
          ))}
        </ol>
      )}
      {!loading && games && <p className="mt-3 text-[12px] text-[var(--cw-muted)]">Via BoardGameGeek.</p>}
    </div>
  );
}
