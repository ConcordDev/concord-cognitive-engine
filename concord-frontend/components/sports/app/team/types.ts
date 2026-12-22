/** What sports.sport-team returns (server/lib/sports/teams.js). */
import type { EventState } from '../types';

export interface Team {
  id: string; sport: string; league: string; leagueName: string; name: string; place: string | null; nick: string;
  abbrev: string | null; color: string | null; alt: string | null; logo: string | null; standing: string | null;
  record: { total: string | null; home: string | null; road: string | null };
  venue: { name: string; city: string | null; photo: string | null } | null; group: string | null;
}
export interface TeamGame {
  id: string; start: string; timeTbd: boolean; state: EventState; statusText: string | null; at: 'home' | 'away' | 'neutral';
  opponent: { id: string | null; name: string; short: string; abbrev: string | null; logo: string | null; color: string | null; rank: number | null };
  us: number | null; them: number | null; result: 'W' | 'L' | 'D' | null; venue: string | null; broadcast: string | null; note: string | null;
}
export type StatLine = Record<string, { label: string; value: string }>;
export interface Player {
  id: string; name: string; short: string; number: string | null; position: string | null; positionName: string | null; photo: string | null;
  height: string | null; weight: string | null; age: number | null; from: string | null; college: string | null; years: number | null;
  injury: { status: string; since: string | null } | null;
  /** Season numbers by group: "game" for basketball, "batting" and "pitching" for baseball. */
  stats: Record<string, StatLine>;
}
export interface Rank { id: 'scored' | 'allowed' | 'margin'; perGame: boolean; low: boolean; rank: number; of: number; shown: string | null; value: number; field: number[] }
export interface TeamPageData {
  team: Team; missing: string[]; fetchedAt: string;
  season: { year: number | null; type: number | null; name: string | null } | null; offSeason: boolean;
  games: TeamGame[] | null; coach: string | null; roster: { name: string; players: Player[] }[] | null;
  table: { name: string | null; columns: string[]; rows: { id: string; name: string; abbrev: string | null; logo: string | null; note: string | null; cells: (string | null)[] }[] } | null;
  ranks: Rank[];
}
