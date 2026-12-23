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
import { SimpleRow } from './simple/SimpleRow';

export interface BoardPageProps { sport: SportDef; league: string; date: string | null; /** Season, part and week ("2026-2-16"), for a sport played by the week. */ week?: string | null }
export interface GamePageProps { sport: SportDef; league: string; eventId: string }

export interface SportDef extends SportInfo {
  /** One game, drawn the way this sport keeps score. Used on every board it appears on. */
  Row: ComponentType<{ event: SportEvent }>;
  Board: ComponentType<BoardPageProps>;
  /** Missing until the sport's own game page is built. */
  Game?: ComponentType<GamePageProps>;
}

const SimpleBoard = dynamic(() => import('./simple/SimpleBoard').then((m) => m.SimpleBoard));

const EXPERIENCES: Record<string, Pick<SportDef, 'Row' | 'Board' | 'Game'>> = {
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
  baseball: {
    Row: BaseballRow as SportDef['Row'],
    Board: dynamic(() => import('./baseball/BaseballBoard').then((m) => m.BaseballBoard)),
    Game: dynamic(() => import('./baseball/BaseballGame').then((m) => m.BaseballGame)),
  },
};

export const SPORTS: SportDef[] = SPORT_INFO.map((s) => ({ ...s, ...(EXPERIENCES[s.id] || { Row: SimpleRow, Board: SimpleBoard }) }));
export const sportById = (id: string | undefined) => SPORTS.find((s) => s.id === id);
