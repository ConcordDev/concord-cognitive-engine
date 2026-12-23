'use client';

import { useState } from 'react';
import Link from 'next/link';
import { openGuestAuth } from '@/lib/guest-bridge';
import { lensCall } from '@/lib/lens-kit/api';
import { BoardFrame, MissingLeagues, UpdatedAt } from '../shared/BoardFrame';
import { useFollows } from '../shared/follows';
import { boardDay, viewerZone } from '../shared/time';
import { useLiveBoard } from '../shared/useLiveBoard';
import { leagueLabel } from '../sports/leagues';
import { sportById } from '../sports/registry';
import { orderGames } from '../sports/useSportBoard';
import type { AllScoresResult } from '../types';

const FIRST = 4;

function League({ group }: { group: AllScoresResult['groups'][number] }) {
  const [all, setAll] = useState(false);
  const { isFollowing } = useFollows();
  const sport = sportById(group.sport);
  if (!sport) return null;
  const name = leagueLabel(sport, { name: group.leagueName });
  const games = orderGames(group.events, (e) => isFollowing(e.league, e.away.id) || isFollowing(e.league, e.home.id));
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="sb-h2">{name}</h2>
        <Link href={`/lenses/sports/${sport.id}?league=${group.league}`} className="sb-open">{name} scoreboard</Link>
      </div>
      <div className="sb-games">{(all ? games : games.slice(0, FIRST)).map((e) => <sport.Row key={e.id} event={e} />)}</div>
      {games.length > FIRST && <button type="button" className="sb-button" aria-expanded={all} onClick={() => setAll((v) => !v)}>{all ? 'Show fewer' : `Show all ${games.length}`}</button>}
    </section>
  );
}

export function AllScoresView({ signedOut = false }: { signedOut?: boolean }) {
  const board = useLiveBoard<AllScoresResult>('all', () => lensCall<AllScoresResult>('sports', 'all-scores', { tz: viewerZone() }), (d) => d.groups.some((g) => g.events.some((e) => e.state === 'live')));
  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <h1 className="sb-title">{board.data ? boardDay(board.data.date) : 'All scores'}</h1>
        {board.data && <UpdatedAt at={board.data.fetchedAt} error={board.error} onRefresh={board.refresh} />}
      </header>
      {signedOut && <p><button type="button" className="sb-open" onClick={() => openGuestAuth()}>Sign in</button> to follow teams and see their games first.</p>}
      <BoardFrame<AllScoresResult> board={board} isEmpty={(d) => d.groups.length === 0 && d.failed.length === 0} empty={{ title: 'No games today', why: 'None of the leagues here play today.' }}>
        {(d) => <div className="space-y-8"><MissingLeagues failed={d.failed} />{d.groups.map((g) => <League key={g.league} group={g} />)}</div>}
      </BoardFrame>
    </div>
  );
}
