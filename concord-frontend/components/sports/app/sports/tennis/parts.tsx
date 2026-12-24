'use client';

/** What the day's board and a tournament's page share. */

import { useState } from 'react';
import { useFollows } from '../../shared/follows';
import { MatchCard } from './Match';
import type { TennisDetail, TennisEvent, TennisMatch } from './types';

export const tournamentHref = (e: Pick<TennisEvent, 'id' | 'sport' | 'league'> & { on: string }) => `/lenses/sports/${e.sport}/game/${e.id}?league=${e.league}&date=${e.on}`;

const NAMES: Record<string, string> = { 'mens-singles': 'Singles', 'womens-singles': 'Singles', 'mens-doubles': 'Doubles', 'womens-doubles': 'Doubles', 'mixed-doubles': 'Mixed doubles' };
export const drawName = (id: string) => NAMES[id] || id.replaceAll('-', ' ');
/** Singles first, then doubles, then mixed. */
export const drawsIn = (details: TennisDetail[]) => [...new Set(details.flatMap((d) => d.draws.map((x) => x.id)))].sort((a, b) => Object.keys(NAMES).indexOf(a) - Object.keys(NAMES).indexOf(b));

export function DrawPicker({ draws, on, onPick }: { draws: string[]; on: string; onPick: (id: string) => void }) {
  if (draws.length < 2) return null;
  return <div className="sb-tools" role="group" aria-label="Singles or doubles">{draws.map((d) => <button key={d} type="button" className="sb-button" aria-pressed={d === on} onClick={() => onPick(d)}>{drawName(d)}</button>)}</div>;
}

const RANK = { live: 0, delayed: 1, scheduled: 2, final: 3, postponed: 4, canceled: 5 };
export function useMatchOrder(league: string) {
  const { isFollowing } = useFollows();
  const mine = (m: TennisMatch) => Number(m.sides.some((s) => s.players.some((p) => isFollowing(league, p.id))));
  return (list: TennisMatch[]) => [...list].sort((a, b) => mine(b) - mine(a) || RANK[a.state] - RANK[b.state] || a.start.localeCompare(b.start));
}

/** A round's matches. The first round of a major has 64, so the rest are one tap away. */
export function Round({ name, matches, sport, league, first = 6, heading: H = 'h3' }: { name: string; matches: TennisMatch[]; sport: string; league: string; first?: number; heading?: 'h2' | 'h3' }) {
  const [all, setAll] = useState(false);
  const order = useMatchOrder(league);
  const list = order(matches);
  return (
    <section className="space-y-3">
      <H className={H === 'h2' ? 'sb-h2' : 'font-semibold'}>{name}</H>
      <div className="sb-games">{(all ? list : list.slice(0, first)).map((m) => <MatchCard key={m.id} match={m} sport={sport} league={league} />)}</div>
      {list.length > first && <button type="button" className="sb-button" aria-expanded={all} onClick={() => setAll((v) => !v)}>{all ? 'Show fewer' : `Show all ${list.length}`}</button>}
    </section>
  );
}
