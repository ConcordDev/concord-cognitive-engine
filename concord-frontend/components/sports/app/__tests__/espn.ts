/**
 * Recorded ESPN replies put through the server's own shaping, so these tests
 * fail if the server and the screens stop agreeing.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { findLeague } from '../../../../../server/lib/sports/registry.js';
import { shapeEvent } from '../../../../../server/lib/sports/events.js';
import type { Board, SportEvent } from '../types';

const AT = '2026-12-22T17:00:00.000Z';
const fx = (name: string) => JSON.parse(readFileSync(path.resolve(process.cwd(), `../server/tests/fixtures/sports-espn/${name}.json`), 'utf8'));

export function board<D>(name: string, leagueId: string): Board<D> {
  const { sport, league } = findLeague(leagueId)!;
  const events = fx(name).events.map((e: unknown) => {
    const event = shapeEvent(e, sport, league);
    return { ...event, detail: sport.module.boardDetail?.(e, event, league) || null } as SportEvent<D>;
  });
  return { sport: sport.id, league: league.id, leagueName: league.name, nav: sport.nav, date: '2026-12-22', week: null, events, fetchedAt: AT, source: 'ESPN' };
}

export function gamePage<P>(name: string, leagueId: string): P {
  const { sport, league } = findLeague(leagueId)!;
  const raw = fx(name);
  const head = raw.header.competitions[0];
  const asEvent = { ...raw.header, date: head.date, status: head.status, competitions: [head] };
  const shaped = shapeEvent(asEvent, sport, league);
  const event = { ...shaped, detail: sport.module.boardDetail(asEvent, shaped, league) };
  return { event, attendance: 100, recap: null, fetchedAt: AT, ...sport.module.eventDetail(raw, event, league) } as P;
}
