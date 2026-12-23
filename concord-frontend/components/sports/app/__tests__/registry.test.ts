import { describe, expect, it, vi } from 'vitest';
import { listSports } from '../../../../../server/lib/sports/registry.js';
import { matchesSport, SPORT_INFO } from '../sports/leagues';
import { SPORTS } from '../sports/registry';

// The real guard needs a server-only package, which a frontend-only install doesn't have.
vi.mock('../../../../../server/lib/ssrf-guard.js', () => ({
  validateSafeFetchUrl: async (url: string) => ({ ok: true, url: new URL(url) }),
  fetchWithPinnedIp: async () => { throw new Error('this test must not reach the network'); },
}));

interface ServerSport { id: string; name: string; nav: string; experience: string; leagues: { id: string }[] }

describe('sports registry', () => {
  it('lists the same sports and leagues, in the same order, as the server', () => {
    const shape = (s: { id: string; name: string; nav: string; leagues: { id: string }[] }) => ({ id: s.id, name: s.name, nav: s.nav, leagues: s.leagues.map((l) => l.id) });
    expect(SPORT_INFO.map(shape)).toEqual((listSports() as ServerSport[]).map(shape));
  });

  it('gives a sport a game page exactly when the server says its experience is full', () => {
    const full = (listSports() as ServerSport[]).filter((s) => s.experience === 'full').map((s) => s.id);
    expect(SPORTS.filter((s) => s.Game).map((s) => s.id)).toEqual(full);
    expect(SPORTS.every((s) => s.Row && s.Board)).toBe(true);
  });

  it('finds both sports called football', () => {
    expect(SPORT_INFO.filter((s) => matchesSport(s, 'football')).map((s) => s.id)).toEqual(['football', 'soccer']);
  });
});
