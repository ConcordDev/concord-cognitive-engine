/**
 * Recorded ESPN replies put through the server's own shaping, so these tests
 * fail if the server and the screens stop agreeing.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { vi } from 'vitest';
import { findLeague } from '../../../../../server/lib/sports/registry.js';
import { shapeEvent } from '../../../../../server/lib/sports/events.js';
import { clearEspnCache } from '../../../../../server/lib/sports/espn-client.js';
import { __setPublicFetchTestTransport } from '../../../../../server/lib/public-fetch.js';
import type { Board, SportEvent } from '../types';

// The real guard needs a server-only package, which a frontend-only install doesn't have.
vi.mock('../../../../../server/lib/ssrf-guard.js', () => ({
  validateSafeFetchUrl: async (url: string) => ({ ok: true, url: new URL(url) }),
  fetchWithPinnedIp: async () => { throw new Error('this test must not reach the network'); },
}));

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

/** Tennis and golf read ESPN themselves, so the recordings are served in place of it. */
export async function solo<T>(leagueId: string, read: string, replies: [RegExp, string][], ...args: unknown[]): Promise<T> {
  clearEspnCache();
  __setPublicFetchTestTransport(async (url: unknown) => {
    const hit = replies.find(([re]) => re.test(String(url)));
    if (!hit) throw new Error(`no reply for ${url}`);
    return { ok: true, status: 200, json: async () => fx(hit[1]) };
  });
  try { return await findLeague(leagueId)!.sport.module[read](findLeague(leagueId), ...args) as T; } finally { __setPublicFetchTestTransport(null); }
}
