/**
 * What each sport looks like. To add one: a folder here with its Row (and its
 * Board and Game when it has them), one entry below, one in ./leagues, and the
 * server's registry entry. The sport bar, home board and routes read this list.
 */
import dynamic from 'next/dynamic';
import type { ComponentType } from 'react';
import type { SportEvent } from '../types';
import { SPORT_INFO, type SportInfo } from './leagues';
import { BasketballRow } from './basketball/BasketballRow';
import { BaseballRow } from './baseball/BaseballRow';
import { FootballRow } from './football/FootballRow';
import { HockeyRow } from './hockey/HockeyRow';
import { SoccerRow } from './soccer/SoccerRow';
import { TennisRow } from './tennis/TennisRow';
import { GolfRow } from './golf/GolfRow';
import { SimpleRow } from './simple/SimpleRow';

export interface BoardPageProps { sport: SportDef; league: string; date: string | null; /** Season, part and week ("2026-2-16"), for a sport played by the week. */ week?: string | null }
export interface GamePageProps { sport: SportDef; league: string; eventId: string; /** A day a tournament was played, for a sport whose tournaments are found by day. */ date?: string | null }
export interface SportView { id: string; label: string; View: ComponentType<Omit<BoardPageProps, 'date'> & { date?: string | null }> }

export interface SportDef extends SportInfo {
  /** One game, drawn the way this sport keeps score. Used on every board it appears on. */
  Row: ComponentType<{ event: SportEvent }>;
  Board: ComponentType<BoardPageProps>;
  /** Missing until the sport's own game page is built. */
  Game?: ComponentType<GamePageProps>;
  /** Pages beside the scoreboard: the sport's own, such as the rankings, then Pick'em, which they all have. `first` names the scoreboard among them. */
  views: { first: string; more: SportView[] };
}

const SimpleBoard = dynamic(() => import('./simple/SimpleBoard').then((m) => m.SimpleBoard));

const RankingView = dynamic(() => import('./RankingView').then((m) => m.RankingView));

const PICKS: SportView = { id: 'picks', label: 'Pick’em', View: dynamic(() => import('../picks/PickBoard').then((m) => m.PickBoard)) };

const EXPERIENCES: Record<string, Pick<SportDef, 'Row' | 'Board' | 'Game'> & Partial<Pick<SportDef, 'views'>>> = {
  football: {
    Row: FootballRow as SportDef['Row'],
    Board: dynamic(() => import('./football/FootballBoard').then((m) => m.FootballBoard)),
    Game: dynamic(() => import('./football/FootballGame').then((m) => m.FootballGame)),
  },
  basketball: {
    Row: BasketballRow as SportDef['Row'],
    Board: dynamic(() => import('./basketball/BasketballBoard').then((m) => m.BasketballBoard)),
    Game: dynamic(() => import('./basketball/BasketballGame').then((m) => m.BasketballGame)),
  },
  hockey: {
    Row: HockeyRow as SportDef['Row'],
    Board: dynamic(() => import('./hockey/HockeyBoard').then((m) => m.HockeyBoard)),
    Game: dynamic(() => import('./hockey/HockeyGame').then((m) => m.HockeyGame)),
  },
  soccer: {
    Row: SoccerRow as SportDef['Row'],
    Board: dynamic(() => import('./soccer/SoccerBoard').then((m) => m.SoccerBoard)),
    Game: dynamic(() => import('./soccer/SoccerGame').then((m) => m.SoccerGame)),
  },
  tennis: {
    Row: TennisRow as unknown as SportDef['Row'],
    Board: dynamic(() => import('./tennis/TennisBoard').then((m) => m.TennisBoard)),
    Game: dynamic(() => import('./tennis/TennisTournament').then((m) => m.TennisTournament)),
    views: { first: 'Scores', more: [{ id: 'rankings', label: 'Rankings', View: RankingView }] },
  },
  golf: {
    Row: GolfRow as unknown as SportDef['Row'],
    Board: dynamic(() => import('./golf/GolfBoard').then((m) => m.GolfBoard)),
    Game: dynamic(() => import('./golf/GolfTournament').then((m) => m.GolfTournament)),
    views: { first: 'Leaderboard', more: [
      { id: 'schedule', label: 'Schedule', View: dynamic(() => import('./golf/GolfSchedule').then((m) => m.GolfSchedule)) },
      { id: 'rankings', label: 'Season points', View: RankingView },
    ] },
  },
  baseball: {
    Row: BaseballRow as SportDef['Row'],
    Board: dynamic(() => import('./baseball/BaseballBoard').then((m) => m.BaseballBoard)),
    Game: dynamic(() => import('./baseball/BaseballGame').then((m) => m.BaseballGame)),
  },
};

export const SPORTS: SportDef[] = SPORT_INFO.map((s) => {
  const own = EXPERIENCES[s.id] || { Row: SimpleRow, Board: SimpleBoard };
  return { ...s, ...own, views: { first: own.views?.first || 'Scores', more: [...(own.views?.more || []), PICKS] } };
});
export const sportById = (id: string | undefined) => SPORTS.find((s) => s.id === id);
