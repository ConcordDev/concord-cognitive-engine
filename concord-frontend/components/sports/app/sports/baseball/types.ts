import type { EventPage, SportEvent, Table } from '../../types';
export interface BaseballSide { innings: (number | null)[]; hits: number | null; errors: number | null }
export interface Situation { first: boolean; second: boolean; third: boolean; outs: number; balls: number | null; strikes: number | null; batter: string | null; pitcher: string | null }
export interface BaseballDetail {
  innings: number; inning: number | null; half: 'top' | 'bottom' | 'middle' | 'end' | null;
  away: BaseballSide; home: BaseballSide; situation: Situation | null;
  probables: { away: { name: string; record: string | null } | null; home: { name: string; record: string | null } | null } | null;
  decisions: { win: string | null; loss: string | null; save: string | null } | null;
}
export type BaseballEvent = SportEvent<BaseballDetail>;
export interface BaseballPage extends EventPage<BaseballDetail> {
  box: Record<'away' | 'home', { batting: Table | null; pitching: Table | null } | null>;
  halves: { label: string; plays: { id: string; text: string; scoring: boolean; outs: number | null; away: number | null; home: number | null }[] }[];
}
