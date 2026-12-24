import type { EventPage, SportEvent } from '../../types';
export type Half = 'away' | 'home';
type Pair = { away: number; home: number };
export interface Scorer { side: Half | null; name: string | null; minute: string | null; how?: string | null }
export interface SoccerDetail { goals: Scorer[]; reds: Scorer[]; shootout: Pair | null; aggregate: Pair | null }
export type SoccerEvent = SportEvent<SoccerDetail>;
export interface Moment {
  id: string; kind: 'goal' | 'miss' | 'yellow' | 'red' | 'sub' | 'break'; side: Half | null; minute: string | null;
  how: string | null; text: string; playerId: string | null; name: string | null;
  /** Who assisted a goal, or who went off for a substitute. */
  other: string | null; away: number; home: number;
}
export interface LineupPlayer {
  id: string | null; name: string; short: string | null; number: string | null; keeper: boolean;
  goals: number; yellow: string | null; red: string | null; off: string | null; on: string | null; for: string | null;
}
/** `rows` run from the goalkeeper forward, left to right. Null when the formation isn't one we can place. */
export interface Lineup { formation: string | null; rows: LineupPlayer[][] | null; starters: LineupPlayer[]; bench: LineupPlayer[] }
export interface SoccerPage extends EventPage<SoccerDetail> {
  timeline: Moment[]; lineups: Record<Half, Lineup | null>;
  teamStats: { label: string; away: string | null; home: string | null }[];
  shootout: { id: string; side: Half | null; name: string | null; scored: boolean }[];
  commentary: { id: string; minute: string | null; text: string }[];
}
