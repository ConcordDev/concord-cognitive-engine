'use client';

/** The frame around one game: way back, who's playing, freshness. The sport fills in the rest. */

import type { ReactNode } from 'react';
import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { formatValue, sourced } from '@/lib/lens-kit/sourced';
import { BoardFrame, UpdatedAt } from '../shared/BoardFrame';
import { FollowButton } from '../shared/FollowButton';
import { Logo, matchName, Recap, sidesOf, Status, teamHref, teamStyle } from '../shared/game-parts';
import { NumberPlate } from '../shared/NumberPlate';
import type { EventPage, Side } from '../types';
import { leagueLabel } from './leagues';
import type { GamePageProps } from './registry';
import { useSportEvent } from './useSportBoard';

function Team({ side, sport, league }: { side: Side; sport: string; league: string }) {
  return (
    <div className="sb-headteam">
      <Logo side={side} size={60} />
      <div className="min-w-0 flex-1">
        <p className={`sb-headname${side.winner ? ' sb-winner' : ''}`}>{side.rank ? <span className="sb-muted">{side.rank} </span> : null}{side.id ? <Link href={teamHref(sport, league, side.id)}>{side.name}</Link> : side.name}</p>
        <div className="flex flex-wrap items-center gap-x-3">{side.record && <span className="sb-muted text-sm">{side.record}</span>}<FollowButton league={league} team={side} /></div>
      </div>
      <NumberPlate value={side.score} size="xl" win={side.winner} />
    </div>
  );
}

export function GamePage<P extends EventPage>({ sport, league, eventId, children }: GamePageProps & { children: (page: P) => ReactNode }) {
  const page = useSportEvent<P>(league, eventId);
  const l = sport.leagues.find((x) => x.id === league) || sport.leagues[0];
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link href={`/lenses/sports/${sport.id}?league=${league}`} className="sb-open"><ChevronLeft size={18} aria-hidden />{leagueLabel(sport, l)} scoreboard</Link>
        {page.data && <UpdatedAt at={page.data.fetchedAt} error={page.error} onRefresh={page.refresh} />}
      </div>
      <BoardFrame<P> board={page} isEmpty={() => false} empty={{ title: '', why: '' }}>
        {(p) => {
          const { event: e } = p;
          const [first, second] = sidesOf(e);
          const crowd = p.attendance
            ? sourced({ value: p.attendance, style: 'integer', source: { kind: 'feed', name: 'ESPN', at: p.fetchedAt }, uncertainty: { kind: 'exact', why: 'counted' } })
            : null;
          return (
            <>
              <header className={`sb-panel sb-head space-y-4${e.state === 'live' ? ' sb-is-live' : ''}`} style={{ ...teamStyle(e[first], '--away'), ...teamStyle(e[second], '--home') }}>
                <h1 className="sr-only">{matchName(e)}</h1>
                <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                  <Status event={e} />
                  {e.venue && <span className="sb-muted">{[e.venue, e.city].filter(Boolean).join(', ')}</span>}
                  {crowd?.ok && <span className="sb-muted">Attendance {formatValue(crowd.n)}</span>}
                  {e.note && <span className="sb-muted">{e.note}</span>}
                </p>
                <div className="grid gap-4 lg:grid-cols-2 lg:gap-10">{[first, second].map((s) => <Team key={s} side={e[s]} sport={sport.id} league={league} />)}</div>
              </header>
              {children(p)}
              <Recap recap={p.recap} />
            </>
          );
        }}
      </BoardFrame>
    </div>
  );
}
