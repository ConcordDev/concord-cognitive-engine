'use client';

import { useMemo, useState } from 'react';
import { lensCall } from '@/lib/lens-kit/api';
import { LensLoading } from '@/components/lens-kit/LensStates';
import { BoardFrame, MissingLeagues, UpdatedAt } from '../shared/BoardFrame';
import { useFollows } from '../shared/follows';
import { Logo, startLabel } from '../shared/game-parts';
import { boardDay, viewerZone } from '../shared/time';
import { useLiveBoard } from '../shared/useLiveBoard';
import { sportById } from '../sports/registry';
import type { SportEvent, TodayResult } from '../types';
import { AllScoresView } from './AllScoresView';
import { FollowPicker, MatchOldFollow } from './FollowPicker';

export function EventRow({ event }: { event: SportEvent }) {
  const Row = sportById(event.sport)?.Row;
  return Row ? <Row event={event} /> : null;
}

function Mine() {
  const { follows } = useFollows();
  const [picking, setPicking] = useState(false);
  const ids = useMemo(() => follows.map((f) => `${f.league}/${f.teamId || f.name}`).sort().join(), [follows]);
  const board = useLiveBoard<TodayResult>(`today:${ids}`, () => lensCall<TodayResult>('sports', 'today', { tz: viewerZone() }), (d) => d.events.some((e) => e.state === 'live'));
  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <h1 className="sb-title">{board.data ? boardDay(board.data.date) : 'Today'}</h1>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="sb-button" aria-expanded={picking} onClick={() => setPicking((v) => !v)}>{picking ? 'Done' : 'Who you follow'}</button>
          {board.data && <UpdatedAt at={board.data.fetchedAt} error={board.error} onRefresh={board.refresh} />}
        </div>
      </header>
      {picking && <FollowPicker />}
      <BoardFrame<TodayResult> board={board} isEmpty={() => false} empty={{ title: '', why: '' }}>
        {(d) => (
          <div className="space-y-6">
            <MissingLeagues failed={d.failed} />
            {d.unmatched.map((f) => <MatchOldFollow key={f.id} follow={f} />)}
            {d.events.length > 0
              ? <div className="sb-games">{d.events.map((e) => <EventRow key={`${e.league}-${e.id}`} event={e} />)}</div>
              : d.failed.length === 0 && <p>No one you follow plays today.</p>}
            {d.next.length > 0 && (
              <section className="space-y-1">
                <h2 className="sb-h2">Coming up</h2>
                <ul className="sb-teams">
                  {d.next.map((n) => {
                    const home = n.event.home.id === n.teamId;
                    const [team, other] = home ? [n.event.home, n.event.away] : [n.event.away, n.event.home];
                    return <li key={`${n.league}-${n.teamId}`}><span className="sb-pair" aria-hidden><Logo side={team} size={30} /><Logo side={other} size={30} /></span><span className="min-w-0 flex-1">{team.name} <span className="sb-muted">{home ? 'vs' : 'at'}</span> {other.name}<br /><span className="sb-muted text-sm">{startLabel(n.event)}</span></span></li>;
                  })}
                </ul>
              </section>
            )}
          </div>
        )}
      </BoardFrame>
    </div>
  );
}

export function TodayView() {
  const { follows, ready, signedIn, error } = useFollows();
  if (!ready) return <LensLoading label="Loading who you follow" rows={6} />;
  // Scores are for everyone; following needs an account.
  if (!signedIn) return <AllScoresView signedOut />;
  if (error && !follows.length) return <div className="space-y-6"><p role="alert" className="sb-warn">{error}</p><AllScoresView /></div>;
  if (!follows.length) {
    return (
      <div className="space-y-4">
        <div><h1 className="sb-title">Who do you follow?</h1><p className="sb-muted">Pick your teams and players, and their games show up here every day.</p></div>
        <FollowPicker />
      </div>
    );
  }
  return <Mine />;
}
