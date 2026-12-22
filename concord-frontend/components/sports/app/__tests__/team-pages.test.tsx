import React from 'react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ call: vi.fn(), params: {} as Record<string, unknown>, query: new URLSearchParams() }));
vi.mock('@/lib/lens-kit/api', () => ({ lensCall: h.call }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ isAuthenticated: true, isLoading: false }) }));
vi.mock('@/lib/guest-bridge', () => ({ openGuestAuth: vi.fn() }));
// The readers below run against saved replies, so nothing reaches the network. The real guard
// needs a server-only package, which a frontend-only install doesn't have.
vi.mock('../../../../../server/lib/ssrf-guard.js', () => ({
  validateSafeFetchUrl: async (url: string) => ({ ok: true, url: new URL(url) }),
  fetchWithPinnedIp: async () => { throw new Error('this test must not reach the network'); },
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), useParams: () => h.params, useSearchParams: () => h.query, usePathname: () => '/lenses/sports' }));

import { findLeague } from '../../../../../server/lib/sports/registry.js';
import { SportRoute } from '../SportRoute';
import { FollowsProvider } from '../shared/follows';
import { useKeptPlace } from '../shell/useKeptPlace';
import { BasketballGame } from '../sports/basketball/BasketballGame';
import { sportById } from '../sports/registry';
import { contrast } from '../team/colour';
import type { PlayerPageData, TeamPageData } from '../team/types';
import { worldFor } from '../team/world';
import { gamePage } from './espn';

const fx = (name: string) => JSON.parse(readFileSync(path.resolve(process.cwd(), `../server/tests/fixtures/sports-espn/${name}.json`), 'utf8'));
const ROUTES: [RegExp, string][] = [
  [/teams\/18\/schedule/, 'team-nba-schedule'], [/teams\/18\/roster/, 'team-nba-roster'], [/teams\/18\/athletes\/statistics/, 'team-nba-stats'], [/news\?team=18/, 'team-nba-news'],
  [/standings/, 'standings-nba'], [/teams\/18$/, 'team-nba'], [/3934672\/stats/, 'player-nba-career'], [/3934672\/overview/, 'player-nba-overview'], [/3934672$/, 'player-nba'],
];
/** Imported by pattern: type-checking the site would follow plain imports through most of the server. */
const lib = (file: string) => import(`../../../../../server/lib/${file}.js`);
const sports = (file: string) => import(`../../../../../server/lib/sports/${file}.js`);
const nba = findLeague('nba')!;
let team: TeamPageData, player: PlayerPageData;
let replies: Record<string, () => unknown>;

beforeEach(async () => {
  vi.unstubAllGlobals();
  const [fetches, transport, espn, teams, players] = await Promise.all([lib('external-fetch'), lib('public-fetch'), sports('espn-client'), sports('teams'), sports('players')]);
  fetches.clearExternalFetchCache(); espn.clearEspnCache();
  const answer = async (url: unknown) => {
    const hit = ROUTES.find(([re]) => re.test(String(url)))!, body = fx(hit[1]);
    return { ok: true, status: 200, headers: new Headers({ 'content-type': 'application/json' }), json: async () => body, text: async () => JSON.stringify(body) };
  };
  transport.__setPublicFetchTestTransport(answer); vi.stubGlobal('fetch', answer);
  team = await teams.readTeamPage(nba, '18');
  player = await players.readPlayerPage(nba, '3934672');
  replies = { 'team-list': () => ({ ok: true, result: { teams: [] } }), 'sport-team': () => ({ ok: true, result: team }), 'sport-player': () => ({ ok: true, result: player }) };
  h.call.mockReset(); h.call.mockImplementation(async (_d: string, name: string) => replies[name]?.() ?? { ok: false, error: `no reply set for ${name}` });
  h.query = new URLSearchParams('league=nba');
});
const open = async (...view: string[]) => {
  h.params = { sport: 'basketball', view };
  const v = render(<FollowsProvider><SportRoute /></FollowsProvider>);
  await screen.findByRole('heading', { level: 1 });
  return v;
};
const BRUNSON = '/lenses/sports/basketball/team/18/player/3934672?league=nba';

describe('a team’s page', () => {
  it('opens on the team, with a tab for each of its pages and the current one marked', async () => {
    await open('team', '18');
    expect(screen.getByRole('heading', { level: 1, name: 'New York Knicks' })).toBeInTheDocument();
    const tabs = within(screen.getByRole('navigation', { name: 'New York Knicks pages' })).getAllByRole('link');
    expect(tabs.map((t) => [t.textContent, t.getAttribute('href')])).toEqual([
      ['Overview', '/lenses/sports/basketball/team/18?league=nba'], ['Roster', '/lenses/sports/basketball/team/18/roster?league=nba'],
      ['Stats', '/lenses/sports/basketball/team/18/stats?league=nba'], ['Schedule', '/lenses/sports/basketball/team/18/schedule?league=nba'],
    ]);
    expect(tabs.filter((t) => t.getAttribute('aria-current')).map((t) => t.textContent)).toEqual(['Overview']);
  });

  it('links every player to their own page, from the roster and the stats table', async () => {
    const v = await open('team', '18', 'roster');
    expect(screen.getByRole('link', { name: 'Jalen Brunson' })).toHaveAttribute('href', BRUNSON);
    expect(screen.getAllByRole('listitem').filter((li) => li.className === 'tw-player')).toHaveLength(team.roster!.flatMap((g) => g.players).length);
    v.unmount();
    await open('team', '18', 'stats');
    expect(within(screen.getByRole('table')).getByRole('link', { name: 'Jalen Brunson' })).toHaveAttribute('href', BRUNSON);
  });

  it('names what ESPN didn’t send instead of leaving a hole', async () => {
    team = { ...team, roster: null, missing: ['roster'] };
    await open('team', '18');
    expect(screen.getByText(/Missing right now because ESPN didn’t answer: roster/)).toBeInTheDocument();
  });

  it('says the team page didn’t load, not that there are no scores', async () => {
    replies['sport-team'] = () => ({ ok: false, error: 'ESPN isn’t answering.' });
    h.params = { sport: 'basketball', view: ['team', '18'] };
    render(<FollowsProvider><SportRoute /></FollowsProvider>);
    expect(await screen.findByText('This team’s page didn’t load')).toBeInTheDocument();
  });
});

describe('a player’s page', () => {
  it('has who they are, this season with league rank, and the way back to the roster', async () => {
    await open('team', '18', 'player', '3934672');
    expect(await screen.findByRole('heading', { level: 1, name: 'Jalen Brunson' })).toBeInTheDocument();
    expect(h.call).toHaveBeenCalledWith('sports', 'sport-player', { league: 'nba', athleteId: '3934672' });
    const season = screen.getByRole('region', { name: player.season!.name! });
    for (const s of player.season!.stats) expect(season).toHaveTextContent(`${s.name}${s.value}`);
    expect(screen.getByText('August 31, 1996')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Knicks roster' })).toHaveAttribute('href', '/lenses/sports/basketball/team/18/roster?league=nba');
  });

  it('charts points first, then whichever column you pick, and the table keeps every number', async () => {
    await open('team', '18', 'player', '3934672');
    expect(await screen.findByRole('heading', { name: 'Points Per Game by season' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'AST' }));
    expect(screen.getByRole('heading', { name: 'Assists Per Game by season' })).toBeInTheDocument();
    const career = player.career[0], ast = career.columns.findIndex((c) => c.label === 'AST');
    const chart = screen.getByRole('region', { name: 'Assists Per Game by season, chart' });
    expect(within(chart).getAllByRole('listitem').map((li) => li.querySelector('strong')!.textContent)).toEqual(career.rows.map((r) => r.cells[ast]));
    expect(within(screen.getByRole('region', { name: `${career.name}, table` })).getAllByRole('row')).toHaveLength(career.rows.length + 2);
    // "3.6-7.7" is made and attempted, not one number, so there's nothing to chart.
    expect(screen.queryByRole('button', { name: 'FG' })).toBeNull();
  });

  it.each([
    ['a defender on tackles, not fumble-return yards', ['GP', 'TOT', 'YDS'], 'TOT'],
    ['a pitcher on strikeouts, not home runs given up', ['GP', 'IP', 'HR', 'K'], 'K'],
    ['a goalie on wins', ['GP', 'WINS', 'SO'], 'WINS'],
  ])('opens %s', async (_what, labels, want) => {
    player = { ...player, career: [{ id: 'x', name: 'Seasons', columns: labels.map((label) => ({ label, name: `name of ${label}` })), total: null, rows: ['2025', '2026'].map((season) => ({ season, team: 'NY', cells: labels.map(() => '4') })) }] };
    await open('team', '18', 'player', '3934672');
    expect(await screen.findByRole('heading', { name: `name of ${want} by season` })).toBeInTheDocument();
  });

  it('a soccer season has a table by competition and no chart', async () => {
    player = { ...player, career: [{ id: 'competitions', name: 'By competition', columns: [{ label: 'G', name: 'Total Goals' }], total: null, rows: [{ season: 'Premier League', team: null, cells: ['3'] }, { season: 'FA Cup', team: null, cells: ['1'] }] }] };
    await open('team', '18', 'player', '3934672');
    expect(await screen.findByRole('heading', { name: 'This season' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /by season/ })).toBeNull();
  });

  it('keeps the team’s world around a player ESPN won’t send, and says which page failed', async () => {
    replies['sport-player'] = () => ({ ok: false, error: 'ESPN isn’t answering.' });
    h.params = { sport: 'basketball', view: ['team', '18', 'player', '3934672'] };
    render(<FollowsProvider><SportRoute /></FollowsProvider>);
    expect(await screen.findByText('This player’s page didn’t load')).toBeInTheDocument();
  });

  it('an address that isn’t a player offers the sports instead', async () => {
    await open('team', '18', 'player', 'nobody');
    expect(screen.getByRole('heading', { name: /no page at that address/ })).toBeInTheDocument();
  });

  it('an unknown league never shows another league’s team with the same number', async () => {
    h.query = new URLSearchParams('league=college-football');
    await open('team', '18');
    expect(screen.getByRole('heading', { name: 'That league isn’t here yet' })).toBeInTheDocument();
    expect(screen.queryByText('Knicks')).toBeNull();
  });
});

it('a new page opens at its top, tabs stay put, and Back returns to where you were', () => {
  const box = { current: document.createElement('div') };
  const Page = ({ at }: { at: string }) => { useKeptPlace(box, at); return null; };
  const scroll = (to: number) => { box.current.scrollTop = to; box.current.dispatchEvent(new Event('scroll')); };
  const go = (key: string, at: string) => { vi.stubGlobal('navigation', { currentEntry: { key } }); return <Page at={at} />; };
  const v = render(go('a', '/t/18/roster'));
  scroll(420);
  v.rerender(go('b', '/t/18/stats'));
  expect(box.current.scrollTop).toBe(420);
  v.rerender(go('c', '/t/18/player/7'));
  expect(box.current.scrollTop).toBe(0);
  v.rerender(go('b', '/t/18/stats')); // Back
  expect(box.current.scrollTop).toBe(420);
  v.rerender(go('d', '/t/18/player/7'));
  v.rerender(go('e', '/t/18')); // the roster link on a player's page is a new visit, not Back
  expect(box.current.scrollTop).toBe(0);
});

it('names in a box score open that player’s page', async () => {
  const page = gamePage<{ event: { away: { id: string } }; box: { away: { players: { id: string; name: string; played?: boolean }[] } } }>('nba-summary-final', 'nba');
  replies['sport-event'] = () => ({ ok: true, result: page });
  render(<FollowsProvider><BasketballGame sport={sportById('basketball')!} league="nba" eventId="1" /></FollowsProvider>);
  const p = page.box.away.players.find((x) => x.played)!;
  await act(async () => {});
  expect(await screen.findByRole('link', { name: p.name })).toHaveAttribute('href', `/lenses/sports/basketball/team/${page.event.away.id}/player/${p.id}?league=nba`);
});

describe('every team’s own colours', () => {
  const steps = ['00', '55', 'aa', 'ff'];
  const all = steps.flatMap((r) => steps.flatMap((g) => steps.map((b) => r + g + b)));
  const pairs: [string | null, string | null][] = [[null, null], ...all.flatMap((a) => all.map((b) => [a, b] as [string, string]))];
  const rgb = (v: unknown) => String(v).match(/\d+/g)!.map(Number);

  it('keep the words readable, whatever two colours a team has', () => {
    const bad: string[] = [];
    for (const [color, alt] of pairs) {
      const v = worldFor({ id: '1', sport: 'basketball', league: 'nba', name: 'A B', nick: 'B', color, alt }).vars as Record<string, string>;
      const check = (what: string, a: string, b: string, need: number) => { const c = contrast(rgb(a), rgb(b)); if (c < need) bad.push(`${color}/${alt} ${what} ${c}`); };
      for (const on of ['--lk-surface', '--lk-surface-raised']) {
        check(`words on ${on}`, '244 246 241', v[on], 7); check(`small print on ${on}`, v['--lk-text-muted'], v[on], 4.5); check(`accent on ${on}`, v['--lk-accent'], v[on], 4.5);
      }
      check('button', v['--lk-on-accent'], v['--lk-accent'], 4.5);
    }
    expect(bad).toEqual([]);
  });

  it('give two teams in the same colours different backdrops', () => {
    const base = { sport: 'basketball', league: 'nba', color: 'c8102e', alt: '000000' };
    const [a, b] = [worldFor({ ...base, id: '14', name: 'Miami Heat', nick: 'Heat' }), worldFor({ ...base, id: '4', name: 'Chicago Bulls', nick: 'Bulls' })];
    expect([a.scene, a.voice]).not.toEqual([b.scene, b.voice]);
    expect(a.seed).not.toBe(b.seed);
  });
});
