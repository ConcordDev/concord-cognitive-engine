'use client';

/** /lenses/sports/<sport>/picks: a league's real games, waiting for a pick. */

import { useState } from 'react';
import Link from 'next/link';
import { openGuestAuth } from '@/lib/guest-bridge';
import { lensCall } from '@/lib/lens-kit/api';
import { BoardFrame, UpdatedAt } from '../shared/BoardFrame';
import { dayName } from '../shared/time';
import { useLiveBoard } from '../shared/useLiveBoard';
import { leagueLabel } from '../sports/leagues';
import type { BoardPageProps } from '../sports/registry';
import { useBoardNav } from '../sports/useBoardNav';
import { PickCard } from './PickCard';
import type { PickBoardData, PickGame } from './types';
import { usePicks, type Picks } from './usePicks';

const FIRST = 40;

function Games({ title, games, picks }: { title: string; games: PickGame[]; picks: Picks }) {
  const [all, setAll] = useState(false);
  if (!games.length) return null;
  return (
    <section className="space-y-3">
      <h2 className="sb-h2">{title}</h2>
      <div className="sb-games sb-games-3">{(all ? games : games.slice(0, FIRST)).map((g) => <PickCard key={g.key} game={g} picks={picks} />)}</div>
      {!all && games.length > FIRST && <button type="button" className="sb-button" onClick={() => setAll(true)}>Show all {games.length}</button>}
    </section>
  );
}

export function PickBoard({ sport, league, date = null, week = null }: Omit<BoardPageProps, 'date'> & { date?: string | null }) {
  const board = useLiveBoard<PickBoardData>(
    `picks:${league}:${date || week || 'now'}`,
    () => lensCall<PickBoardData>('sports', 'pickem-board', { league, ...(date ? { date: date.replaceAll('-', '') } : week ? { week } : {}) }),
    (b) => b.games.some((g) => g.state === 'live'),
  );
  const picks = usePicks();
  const shown = board.data && { date: board.data.date, weeks: board.data.weeks, weekKey: board.data.week };
  const { heading, controls, goTo } = useBoardNav({ sport, league, date, week, shown, page: '/picks' });
  const name = leagueLabel(sport, sport.leagues.find((l) => l.id === league) || sport.leagues[0]);
  const many = sport.unit?.[1] || 'games';
  const games = board.data?.games || [];
  const open = games.filter((g) => g.open && Date.parse(g.start) > Date.now()), made = open.filter((g) => picks.choiceOf(g.key)).length;
  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div className="min-w-0"><p className="sb-muted text-sm">{name} pick’em</p><h1 className="sb-title">{heading || 'Who wins?'}</h1></div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">{controls}{board.data && <UpdatedAt at={board.data.fetchedAt} error={board.error} onRefresh={board.refresh} what="games" />}</div>
      </header>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <p>
          {!picks.ready || picks.signedIn ? open.length > 0 ? <><strong>{made} of {open.length} picked.</strong> Tap a pick again to take it back. Picks close when the game starts, and nothing is ever staked.</> : 'Picks close when the game starts, and nothing is ever staked.'
            : <>Pick who wins before it starts. It’s for fun: nothing is ever staked.</>}
        </p>
        {picks.ready && !picks.signedIn ? <button type="button" className="sb-button" onClick={() => openGuestAuth()}>Sign in to pick</button>
          : <Link href="/lenses/sports?view=picks" className="sb-open">Your record and groups</Link>}
      </div>
      {picks.signedIn && picks.board.error && <p role="status" className="sb-warn text-sm">Couldn’t load your picks. {picks.board.error}</p>}
      {board.data && !open.length && games.length > 0 && !date && !week && (
        <p>No {name} {many} to pick right now.{board.data.next ? ` ${board.data.nextName ? `${board.data.nextName} starts` : 'Play starts again'} ${dayName(board.data.next)}.` : ''}</p>
      )}
      <BoardFrame<PickBoardData>
        board={board} isEmpty={(b) => !b.games.length} loading="Loading games" failed="No games right now"
        empty={{
          title: `No ${many} to pick`, why: board.data?.next && !date ? `${board.data.nextName || 'Play'} starts ${dayName(board.data.next)}.` : `ESPN lists no ${name} ${many} for ${heading && (date || week) ? heading : 'the next few days'}.`,
          action: date || week ? { label: 'Go to the next ones', onClick: () => goTo(null) } : undefined,
        }}
      >
        {() => (
          <div className="space-y-7">
            <Games title="Open" games={open} picks={picks} />
            <Games title="Closed" games={games.filter((g) => !open.includes(g))} picks={picks} />
          </div>
        )}
      </BoardFrame>
    </div>
  );
}
