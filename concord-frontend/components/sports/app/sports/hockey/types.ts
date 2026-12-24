import type { EventPage, SportEvent, Table } from '../../types';
export type Half = 'away' | 'home';
export interface Goalie { name: string; line: string | null; role: 'expected' | 'confirmed' | 'won' | 'lost' }
export interface HockeyDetail {
  periods: string[]; away: (number | null)[]; home: (number | null)[];
  shots: { away: number; home: number } | null; goalies: Record<Half, Goalie | null> | null;
}
export type HockeyEvent = SportEvent<HockeyDetail>;
interface Moment { id: string; period: string; clock: string | null; side: Half | null }
/** `total` is the player's count for the season, this one included. */
export interface Skater { id: string | null; name: string | null; total: number | null }
export interface Goal extends Moment { text: string; how: string | null; scorer: Skater | null; assists: Skater[]; away: number | null; home: number | null }
export interface Penalty extends Moment { name: string | null; call: string; on: string | null; minutes: number | null; kind: string | null }
export interface HockeyPlay extends Moment { text: string; kind: 'goal' | 'shot' | 'penalty' | 'other'; away: number | null; home: number | null }
export interface HockeyPage extends EventPage<HockeyDetail> {
  teamStats: { label: string; away: string | null; home: string | null }[];
  box: Record<Half, { name: string; table: Table }[] | null>;
  goals: Goal[]; penalties: Penalty[]; plays: HockeyPlay[];
  shootout: { id: string; side: Half | null; name: string | null; scored: boolean; text: string }[];
  stars: { id: string | null; name: string; side: Half | null }[];
}
