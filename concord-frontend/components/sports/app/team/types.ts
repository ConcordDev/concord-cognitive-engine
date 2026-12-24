/** What sports.sport-team returns (server/lib/sports/teams.js). */
import type { EventState } from '../types';
import type { TennisMatch } from '../sports/tennis/types';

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

/** What sports.sport-player returns (server/lib/sports/players.js). */
export interface Column { label: string; name: string }
export interface CareerTable { id: string; name: string; columns: Column[]; rows: { season: string; team: string | null; cells: string[] }[]; total: string[] | null }
export interface PlayerPageData {
  player: {
    id: string; name: string; country?: string | null; flag?: string | null; number: string | null; position: string | null; positionName: string | null; photo: string | null;
    height: string | null; weight: string | null; age: number | null; born: string | null; from: string | null; college: string | null;
    draft: string | null; experience: string | null; hand: string | null; debut: number | null;
    injury: { status: string; since: string | null } | null; team: { id: string; name: string; abbrev: string | null } | null;
  };
  season: { name: string | null; stats: { label: string; name: string; value: string; rank: string | null }[] } | null;
  fetchedAt: string; missing: string[]; career: CareerTable[];
  recent: { name: string; columns: Column[]; rows: { id: string; start: string; at: 'home' | 'away'; result: 'W' | 'L' | 'D' | null; score: string | null; opponent: { id: string | null; name: string; abbrev: string | null; logo: string | null }; cells: string[] }[] } | null;
  awards: { name: string; times: string | null; seasons: string[] }[];
  /** Tennis: the last eight weeks, newest first. */
  matches?: { tournament: string; tournamentId: string; on: string; start: string; match: TennisMatch }[] | null;
  /** Golf: the last tournaments, newest first. */
  tournaments?: { id: string; name: string; start: string; position: string | null; status: string; score: string | null; rounds: number[] }[] | null;
}
