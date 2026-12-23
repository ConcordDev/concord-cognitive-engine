/** Shapes the server's sports actions return (server/lib/sports/events.js and each sport's module). */

export type EventState = 'scheduled' | 'live' | 'final' | 'delayed' | 'postponed' | 'canceled';

export interface Side {
  id: string | null; name: string; short: string; abbrev: string | null; logo: string | null;
  score: number | null; winner: boolean; record: string | null; rank: number | null;
  /** The team's own colour, six hex digits, when ESPN gives one. */
  color?: string | null;
}

export interface SportEvent<D = unknown> {
  id: string; kind: 'match' | 'tournament' | 'leaderboard';
  sport: string; league: string; leagueName: string;
  start: string; timeTbd: boolean; state: EventState; statusText: string | null;
  period: number | null; clock: string | null; venue: string | null; city: string | null;
  broadcast: string | null; note: string | null;
  away: Side; home: Side; detail: D | null;
}

export interface SeasonWeek { key: string; label: string; part: string | null; dates: string | null }

export interface Board<D = unknown> {
  sport: string; league: string; leagueName: string; nav: 'day' | 'week';
  date: string | null; week: number | null; events: SportEvent<D>[]; fetchedAt: string; source: string;
  /** Sports played by the week only: the season's weeks, which one this is, and who isn't playing. */
  weeks?: SeasonWeek[]; weekKey?: string | null; byes?: string[];
}

export interface EventPage<D = unknown> {
  event: SportEvent<D>; attendance: number | null;
  recap: { headline: string; body: string } | null; fetchedAt: string;
}

export interface TeamHit { id: string; name: string; abbrev: string | null; logo: string | null; sport: string; league: string; leagueName: string }
export interface Follow { id: string; name: string; league: string; teamId?: string; sport?: string; abbrev?: string | null; logo?: string | null }

export interface FailedLeague { league: string; name: string; sport?: string }
export interface TodayResult {
  date: string; tz: string; fetchedAt: string; failed: FailedLeague[]; events: SportEvent[];
  next: { teamId: string; league: string; event: SportEvent }[]; follows: Follow[]; unmatched: Follow[];
}
export interface AllScoresResult {
  date: string; tz: string; fetchedAt: string; failed: FailedLeague[];
  groups: { sport: string; league: string; leagueName: string; events: SportEvent[] }[];
}
export interface SportNow { id: string; name: string; live: number | null; today: number | null; nextStart: string | null }

export interface Table {
  columns: string[]; totals: string[] | null;
  players: { id: string | null; name: string; short: string | null; position: string | null; starter: boolean; played?: boolean; stats: string[] }[];
}
