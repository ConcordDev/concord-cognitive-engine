/** Matches and draws, as server/lib/sports/tennis.js shapes them. */
import type { EventState, Person, SoloEvent } from '../../types';

export interface TennisSet { games: number | null; tiebreak: number | null; won: boolean }
export interface TennisSide { name: string; short: string; players: Person[]; seed: number | null; winner: boolean; sets: TennisSet[] }
export interface TennisMatch {
  id: string; draw: string; round: string | null; start: string; timeTbd: boolean; state: EventState;
  statusText: string | null; ending: string | null; court: string | null; bestOf: number | null; sides: TennisSide[];
}
export interface TennisDetail {
  major: boolean; /** A day it was played, which is how ESPN finds it again. */ on: string;
  draws: { id: string; name: string }[]; rounds: Record<string, string[]>;
  champions: Record<string, { name: string; players: Person[] }>; matches: TennisMatch[];
}
export type TennisEvent = SoloEvent<TennisDetail>;
export interface TennisPage { event: TennisEvent; fetchedAt: string }
