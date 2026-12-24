'use client';

/** The frame around a tournament's own page: way back, freshness, then whatever the sport draws. */

import type { ReactNode } from 'react';
import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { leagueLabel } from '../sports/leagues';
import type { GamePageProps } from '../sports/registry';
import { useSportEvent } from '../sports/useSportBoard';
import { BoardFrame, UpdatedAt } from './BoardFrame';

export function TournamentFrame<P extends { event: { state: string }; fetchedAt: string }>({ sport, league, eventId, date = null, back, children }: GamePageProps & { back: string; children: (page: P) => ReactNode }) {
  const page = useSportEvent<P>(league, eventId, date);
  const l = sport.leagues.find((x) => x.id === league) || sport.leagues[0];
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link href={`/lenses/sports/${sport.id}?league=${league}`} className="sb-open"><ChevronLeft size={18} aria-hidden />{leagueLabel(sport, l)} {back}</Link>
        {page.data && <UpdatedAt at={page.data.fetchedAt} error={page.error} onRefresh={page.refresh} />}
      </div>
      <BoardFrame<P> board={page} isEmpty={() => false} empty={{ title: '', why: '' }} loading="Loading tournament" failed="This tournament didn’t load">{children}</BoardFrame>
    </div>
  );
}
