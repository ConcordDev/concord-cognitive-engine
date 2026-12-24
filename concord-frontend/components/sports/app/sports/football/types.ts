import type { EventPage, SportEvent, Table } from '../../types';
export type Half = 'away' | 'home';
export interface FootballLeader { kind: 'passing' | 'rushing' | 'receiving'; side: Half | null; name: string; line: string }
export interface FieldSituation {
  possession: Half | null; down: string | null; toGo: number | null; spotText: string | null;
  /** Whose half the ball is in, and that side's yard line. No side means midfield. */
  spot: { side: Half | null; yard: number } | null;
  redZone: boolean; timeouts: { away: number; home: number } | null; lastPlay: string | null;
}
export interface FootballDetail {
  periods: string[]; away: (number | null)[]; home: (number | null)[];
  leaders: FootballLeader[]; situation: FieldSituation | null;
}
export type FootballEvent = SportEvent<FootballDetail>;
export interface FootballPlay { id: string; text: string; period: string; clock: string | null; scoring: boolean; down: string | null; away: number | null; home: number | null }
export interface Drive { id: string; side: Half | null; result: string | null; summary: string | null; start: string | null; scored: boolean; plays: FootballPlay[] }
export interface FootballPage extends EventPage<FootballDetail> {
  teamStats: { label: string; away: string | null; home: string | null }[];
  box: Record<Half, { name: string; table: Table }[] | null>;
  drives: Drive[];
  scoring: { id: string; text: string; period: string; clock: string | null; side: Half | null; kind: string | null; away: number | null; home: number | null }[];
}
