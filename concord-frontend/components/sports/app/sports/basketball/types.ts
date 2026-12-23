import type { EventPage, SportEvent, Table } from '../../types';
export interface Leader { name: string; points: string }
export interface BasketballDetail {
  periods: string[]; away: (number | null)[]; home: (number | null)[];
  leaders: { away: Leader | null; home: Leader | null };
}
export type BasketballEvent = SportEvent<BasketballDetail>;
export interface BasketballPlay { id: string; text: string; period: string; clock: string | null; side: 'home' | 'away' | null; scoring: boolean; away: number | null; home: number | null }
export interface BasketballPage extends EventPage<BasketballDetail> {
  teamStats: { label: string; away: string | null; home: string | null }[];
  box: { away: Table | null; home: Table | null };
  plays: BasketballPlay[];
}
