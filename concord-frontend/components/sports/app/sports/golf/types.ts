/** Leaderboards and scorecards, as server/lib/sports/golf.js shapes them. */
import type { Person, SoloEvent } from '../../types';

export interface GolfPlayer {
  id: string; name: string; players: Person[]; position: string | null; moved: number;
  status: 'playing' | 'waiting' | 'finished' | 'cut' | 'out'; statusText: string | null;
  score: string | null; strokes: number | null; today: string | null; thru: string | null; teeTime: string | null;
  rounds: number[]; playoff: boolean; winner: boolean; prize: string | null;
}
export interface Course { id: string; name: string; par: number | null; yards: number | null; holes: { n: number; par: number; yards: number }[] }
export interface GolfDetail {
  major: boolean; rounds: number; round: number | null; purse: string | null; defending: string | null;
  format: 'stroke' | 'match' | 'none'; courses: Course[]; field: number; players: GolfPlayer[];
}
export type GolfEvent = SoloEvent<GolfDetail>;
export interface Card { round: number; strokes: (number | null)[]; toPar: (number | null)[] }
export interface GolfPage { event: GolfEvent; cards: Record<string, Card[]>; missing: string[]; fetchedAt: string }
export interface Season { events: { id: string; name: string; start: string; end: string }[]; next: { id: string } | null; fetchedAt: string }
