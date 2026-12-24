/** What the server's pickem-* actions return (server/lib/sports/pickem.js). */
import type { EventState, SeasonWeek } from '../types';

export interface Choice { id: string; name: string; short: string; logo: string | null; color: string | null; record: string | null; score: number | null }

export interface PickGame {
  key: string; sport: string; league: string; leagueName: string; eventId: string; matchId: string | null; on: string;
  title: string; about: string | null; start: string; timeTbd: boolean; state: EventState; statusText: string | null;
  /** The server's word on whether a pick can still be made. */
  open: boolean; choices: Choice[];
  result: { winner?: string; answer?: string; off?: string } | null;
}

export interface PickBoardData {
  sport: string; league: string; date: string | null; week: string | null; weeks: SeasonWeek[];
  next: string | null; nextName: string | null; games: PickGame[]; fetchedAt: string;
}

export type PickResult = 'pending' | 'won' | 'lost' | 'void';
export interface Pick {
  id: string; key: string; sport: string; league: string; leagueName: string; eventId: string; matchId: string | null; on: string;
  title: string; about: string | null; start: string; choice: string; choiceName: string; logo: string | null;
  result: PickResult; why: string | null; answer: string | null;
}

export interface Tally { won: number; lost: number; off: number; waiting: number; rate: number | null }
export interface MyPicks {
  picks: Pick[]; record: Tally & { sports: (Tally & { sport: string })[] };
  /** Games ESPN couldn't be asked about just now. */
  unanswered: number;
  /** How many picks were made by hand before Pick'em used real games. */
  typed: number; fetchedAt: string;
}

export interface GroupCard { id: string; name: string; sport: string | null; members: number; owner: boolean; createdAt: string; place?: number; tied?: boolean; won?: number; lost?: number }
export interface GroupRow extends Tally { id: number; name: string; place: number; tied: boolean; me: boolean; owner: boolean; week: Tally }
export interface GroupGame { key: string; sport: string; league: string; title: string; about: string | null; start: string; answer: string | null; why: string | null; picks: { name: string; choiceName: string; logo: string | null; result: PickResult }[] }
export interface Group extends GroupCard { code: string; table: GroupRow[]; games: GroupGame[]; unanswered: number; fetchedAt: string }
