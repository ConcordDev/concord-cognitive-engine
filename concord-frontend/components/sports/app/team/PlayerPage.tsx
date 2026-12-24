'use client';

/**
 * A tennis player or golfer: /lenses/sports/<sport>/player/<id>. They have no
 * team, so the page takes its colours from their flag and is otherwise the
 * same as any other player's.
 */

import { useMemo } from 'react';
import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { lensCall } from '@/lib/lens-kit/api';
import { BoardFrame } from '../shared/BoardFrame';
import { countryColors } from '../shared/countries';
import { FollowButton } from '../shared/FollowButton';
import { Flag, PersonLink } from '../shared/people';
import { dayName } from '../shared/time';
import { useLiveBoard } from '../shared/useLiveBoard';
import { leagueLabel } from '../sports/leagues';
import { par } from '../sports/golf/Leaderboard';
import type { SportDef } from '../sports/registry';
import { setsOf } from '../sports/tennis/Match';
import { tournamentHref } from '../sports/tennis/parts';
import { About, Career, PlayerHero } from './PlayerView';
import type { PlayerPageData } from './types';
import { useWorld } from './WorldContext';
import { worldFor } from './world';
import './team.css';

type Played = NonNullable<PlayerPageData['matches']>[number];

function MatchLine({ item: { match: m }, id, sport, league }: { item: Played; id: string; sport: string; league: string }) {
  const at = m.sides.findIndex((s) => s.players.some((p) => p.id === id));
  const us = m.sides[at], them = m.sides[1 - at];
  if (!us || !them) return null;
  const partner = us.players.find((p) => p.id !== id);
  const done = m.state === 'final', won = us.winner;
  const score = setsOf(m).map((s) => `${s[at as 0 | 1].games}–${s[(1 - at) as 0 | 1].games}`).join('  ');
  return (
    <li className="tw-game">
      {done ? <span className={`tw-result tw-${won ? 'W' : 'L'}`}><span className="sr-only">{won ? 'Won' : 'Lost'}</span><span aria-hidden>{won ? 'W' : 'L'}</span></span> : <span className="tw-result" aria-hidden>–</span>}
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2">{them.players.map((p, i) => <span key={p.id || i} className="inline-flex items-center gap-2"><Flag person={p} size={20} /><PersonLink person={p} sport={sport} league={league} /></span>)}</span>
        <span className="sb-muted text-sm">{[m.round, dayName(m.start), partner && `with ${partner.name}`].filter(Boolean).join(', ')}</span>
      </span>
      <span className="sb-num text-right">{m.ending === 'Walkover' ? 'Walkover' : score || (m.state === 'live' ? 'Playing now' : '')}{m.ending === 'Retired' && <span className="sb-muted block text-sm">Retired</span>}</span>
    </li>
  );
}

function Matches({ items, id, sport, league }: { items: Played[]; id: string; sport: string; league: string }) {
  if (!items.length) return <section className="sb-panel tw-full"><h2 className="sb-h2">Recent matches</h2><p>ESPN has no matches for this player in the last eight weeks of the tour.</p></section>;
  const events = [...new Map(items.map((i) => [i.tournamentId, i])).values()];
  return (
    <section className="tw-full space-y-3" aria-labelledby="tw-matches">
      <h2 id="tw-matches" className="sb-h2">Recent matches</h2>
      <div className="tw-months">{events.map((e) => (
        <section key={e.tournamentId} className="sb-panel">
          <h3 className="font-semibold"><Link href={tournamentHref({ id: e.tournamentId, sport, league, on: e.on })} className="tw-link">{e.tournament}</Link></h3>
          <ul>{items.filter((i) => i.tournamentId === e.tournamentId).map((i) => <MatchLine key={i.match.id} item={i} id={id} sport={sport} league={league} />)}</ul>
        </section>
      ))}</div>
    </section>
  );
}

function Tournaments({ items, league }: { items: NonNullable<PlayerPageData['tournaments']>; league: string }) {
  if (!items.length) return null;
  const rounds = Math.max(...items.map((t) => t.rounds.length));
  return (
    <section className="sb-panel tw-full" aria-labelledby="tw-tournaments">
      <h2 id="tw-tournaments" className="sb-h2">Recent tournaments</h2>
      <div className="sb-scroll" tabIndex={0} role="region" aria-label="Recent tournaments">
        <table className="sb-stats tw-table">
          <caption className="sr-only">Recent tournaments</caption>
          <thead><tr><th scope="col">Tournament</th><th scope="col">Finish</th><th scope="col">To par</th>{Array.from({ length: rounds }, (_, i) => <th key={i} scope="col"><abbr title={`Round ${i + 1}`}>R{i + 1}</abbr></th>)}</tr></thead>
          <tbody>{items.map((t) => (
            <tr key={t.id}>
              <th scope="row"><Link href={`/lenses/sports/golf/game/${t.id}?league=${league}`} className="tw-link">{t.name}</Link><span className="sb-muted block text-sm">{dayName(t.start)}</span></th>
              <td>{t.position || (t.status === 'cut' ? 'Missed cut' : '–')}</td><td>{par(t.score) ?? '–'}</td>
              {Array.from({ length: rounds }, (_, i) => <td key={i}>{t.rounds[i] ?? '–'}</td>)}
            </tr>
          ))}</tbody>
        </table>
      </div>
    </section>
  );
}

export function PlayerPage({ sport, league, playerId }: { sport: SportDef; league: string; playerId: string }) {
  const board = useLiveBoard<PlayerPageData>(`player:${league}:${playerId}`, () => lensCall<PlayerPageData>('sports', 'sport-player', { league, athleteId: playerId }), (d) => !!d.matches?.some((m) => m.match.state === 'live'));
  const p = board.data?.player;
  const world = useMemo(() => {
    if (!p) return null;
    const colors = countryColors(p.flag);
    const crest = { logo: p.flag || null, abbrev: null, color: colors?.[0] || null };
    return { ...worldFor({ id: playerId, sport: sport.id, league, name: p.country || p.name, nick: p.country || p.name, color: colors?.[0] || null, alt: colors?.[1] || null }), photo: null, crest };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p?.flag, p?.country, p?.name, playerId, sport.id, league]);
  useWorld(world);
  const l = sport.leagues.find((x) => x.id === league) || sport.leagues[0];
  return (
    <div className="tw">
      <Link href={`/lenses/sports/${sport.id}?league=${league}`} className="sb-open tw-back"><ChevronLeft size={18} aria-hidden />{leagueLabel(sport, l)}</Link>
      <BoardFrame<PlayerPageData> board={board} isEmpty={() => false} empty={{ title: '', why: '' }} loading="Loading player" failed="This player’s page didn’t load">
        {(d) => world && (
          <div className="tw">
            <PlayerHero data={d} mark={{ logo: d.player.flag || null }} place="on tour" world={world} board={board} under={<>
              {d.player.country && <span className="inline-flex items-center gap-2"><Flag person={{ flag: d.player.flag || null, country: null }} size={24} />{d.player.country}</span>}
              <FollowButton league={league} team={d.player} />
            </>} />
            {d.missing.length > 0 && <p role="status" className="sb-warn text-sm">Missing right now because ESPN didn’t answer: {d.missing.join(', ')}.</p>}
            <div className="tw-grid tw-view">
              {d.matches && <Matches items={d.matches} id={playerId} sport={sport.id} league={league} />}
              {d.tournaments && <Tournaments items={d.tournaments} league={league} />}
              {d.career.length > 0 && <Career tables={d.career} seasons={false} />}
              <div className="tw-pair tw-full"><About p={d.player} /></div>
            </div>
          </div>
        )}
      </BoardFrame>
    </div>
  );
}
