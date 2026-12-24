'use client';
import { TournamentFrame } from '../../shared/TournamentFrame';
import type { GamePageProps } from '../registry';
import { Tournament } from './Tournament';
import type { GolfPage } from './types';

export function GolfTournament(props: GamePageProps) {
  return <TournamentFrame<GolfPage> {...props} back="leaderboard">{(p) => <Tournament event={p.event} at={p.fetchedAt} />}</TournamentFrame>;
}
