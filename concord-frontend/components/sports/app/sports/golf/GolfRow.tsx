'use client';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { Flag } from '../../shared/people';
import { Names, par } from './Leaderboard';
import { GolfStatus } from './Tournament';
import type { GolfEvent } from './types';

/** The top of the leaderboard, or just the players you follow, on Today and All scores. */
export function GolfRow({ event: e }: { event: GolfEvent }) {
  const live = e.state === 'live';
  return (
    <article className={`sb-panel sb-game${live ? ' sb-is-live' : ''}`}>
      <div className="flex items-center justify-between gap-3 text-sm">
        <GolfStatus event={e} />
        <Link href={`/lenses/sports/golf/game/${e.id}?league=${e.league}`} className="sb-open" aria-label={`${e.name}, leaderboard`}>Leaderboard<ChevronRight size={16} aria-hidden /></Link>
      </div>
      <div className="space-y-1">
        <h3 className="text-lg font-semibold">{e.name}</h3>
        <ol className="sb-short">
          {e.detail.players.map((p) => (
            <li key={p.id}>
              <span className="sb-num sb-muted">{p.position || p.statusText || '–'}</span>
              <span className="sb-ranked">{p.players.map((x, i) => <Flag key={x.id || i} person={x} />)}<Names player={p} sport={e.sport} league={e.league} /></span>
              {live && <span className="sb-num sb-muted text-sm">{p.thru ? `thru ${p.thru}` : ''}</span>}
              <span className={`sb-plate sb-topar${p.winner || (live && p.position?.replace('T', '') === '1') ? ' sb-win' : ''}`}>{par(p.score) ?? '–'}</span>
            </li>
          ))}
        </ol>
      </div>
    </article>
  );
}
