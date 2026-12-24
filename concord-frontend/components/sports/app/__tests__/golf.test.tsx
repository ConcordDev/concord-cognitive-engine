import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock('@/lib/lens-kit/api', () => ({ lensCall: h.call }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ isAuthenticated: true, isLoading: false }) }));
vi.mock('@/lib/guest-bridge', () => ({ openGuestAuth: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }), useParams: () => ({}), useSearchParams: () => new URLSearchParams(), usePathname: () => '/lenses/sports',
}));

import { FollowsProvider } from '../shared/follows';
import { GolfBoard } from '../sports/golf/GolfBoard';
import { GolfRow } from '../sports/golf/GolfRow';
import { GolfSchedule } from '../sports/golf/GolfSchedule';
import { GolfTournament } from '../sports/golf/GolfTournament';
import type { GolfPage, GolfPlayer, Season } from '../sports/golf/types';
import { sportById } from '../sports/registry';
import { PlayerPage } from '../team/PlayerPage';
import type { PlayerPageData } from '../team/types';
import { solo } from './espn';

const sport = sportById('golf')!;
const text = (el: Element | null) => el?.textContent?.replace(/\s+/g, ' ') ?? '';
const show = (ui: React.ReactElement) => render(<FollowsProvider>{ui}</FollowsProvider>);
const reply = (name: string, result: unknown, teams: unknown[] = []) => h.call.mockImplementation(async (_d: string, n: string) => (n === name ? { ok: true, result } : { ok: true, result: { teams } }));
const IDS: Record<string, string> = { 'golf-leaderboard': '401811941', 'golf-playoff': '401811931', 'golf-teams': '401811943', 'golf-match-play': '401824815' };
const page = (file: string) => solo<GolfPage>('pga', 'readEvent', [[/golf\/leaderboard/, file], [/scoreboard/, 'golf-cards']], IDS[file]);
const open = async (p: GolfPage, teams: unknown[] = []) => {
  reply('sport-event', p, teams);
  show(<GolfTournament sport={sport} league="pga" eventId={p.event.id} />);
  await screen.findByRole('heading', { level: 1 });
};
const row = (name: string) => screen.getAllByRole('row', { name: new RegExp(name) })[0];
beforeEach(() => { h.call.mockReset(); h.call.mockResolvedValue({ ok: true, result: { teams: [] } }); });

describe('the leaderboard', () => {
  it('names the winner, the course and last year’s winner, then every round', async () => {
    await open(await page('golf-leaderboard'));
    expect(screen.getByText('Winner').parentElement).toHaveTextContent('Rory McIlroy');
    expect(text(screen.getByText('Course').parentElement)).toContain('Augusta National Golf Club, par 72, 7,565 yards');
    expect(within(row('Rory McIlroy')).getAllByRole('cell').slice(0, 7).map(text)).toEqual(['1', '−12', '67', '65', '73', '71', '276']);
    expect(screen.queryByRole('columnheader', { name: 'Thru' })).toBeNull();
  });

  it('keeps players who missed the cut out of the leaders, in a group of their own', async () => {
    await open(await page('golf-leaderboard'));
    expect(screen.queryByText('Missed the cut')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Show all/ }));
    expect(screen.getByText('Missed the cut')).toBeTruthy();
  });

  it('opens a scorecard with every hole, birdies and bogeys marked in words too', async () => {
    await open(await page('golf-leaderboard'));
    fireEvent.click(screen.getByRole('button', { name: 'Rory McIlroy, scorecard' }));
    const front = await screen.findByRole('table', { name: 'Holes 1 to 9' });
    expect(within(front).getByRole('row', { name: /^Par/ })).toHaveTextContent(/36$/);
    expect(text(within(front).getByRole('row', { name: /^R1/ }))).toContain('4 birdie');
    expect(text(front)).toContain('bogey');
    fireEvent.click(screen.getByRole('button', { name: 'Rory McIlroy, scorecard' }));
    expect(screen.queryByRole('table', { name: 'Holes 1 to 9' })).toBeNull();
  });

  it('says why a scorecard isn’t there', async () => {
    const p = await page('golf-leaderboard');
    await open({ ...p, cards: {} });
    fireEvent.click(screen.getByRole('button', { name: 'Rory McIlroy, scorecard' }));
    expect(await screen.findByText('ESPN has no hole-by-hole scores for this player.')).toBeTruthy();
  });

  it('while it’s on, shows today, holes played and tee times, with players you follow pinned', async () => {
    const p = await page('golf-leaderboard');
    const [a, b, c, d] = p.event.detail.players;
    const on = (x: GolfPlayer, more: Partial<GolfPlayer>): GolfPlayer => ({ ...x, winner: false, ...more });
    p.event = { ...p.event, state: 'live', statusText: 'Round 3', detail: { ...p.event.detail, players: [
      on(a, { position: 'T1', status: 'playing', today: '-4', thru: '12*', moved: 3 }), on(b, { position: 'T1', status: 'playing', today: 'E', thru: '9', moved: -1, score: a.score }),
      on(c, { position: '3', status: 'waiting', today: null, thru: null, teeTime: '2026-04-11T18:10:00Z', moved: 0 }), on(d, { position: null, status: 'out', statusText: 'WD' }),
    ] } };
    await open(p, [{ league: 'pga', id: 'f1', teamId: b.players[0].id, name: b.name, kind: 'player' }]);
    expect(await screen.findByText('Players you follow')).toBeTruthy();
    expect(screen.getByText('2 players tied')).toBeTruthy();
    expect(within(row(a.name)).getByText('12*')).toBeTruthy();
    expect(screen.getByText('* started on the 10th hole')).toBeTruthy();
    expect(text(row(c.name))).toMatch(/\d:10/);
    fireEvent.click(screen.getByRole('button', { name: /Show all/ }));
    expect(screen.getByText('Withdrew or disqualified')).toBeTruthy();
  });

  it('marks a playoff, and names both players of a pair', async () => {
    await open(await page('golf-playoff'));
    expect(screen.getAllByText('Playoff')).toHaveLength(2);
    h.call.mockResolvedValue({ ok: true, result: { teams: [] } });
    const pairs = await page('golf-teams');
    show(<GolfRow event={pairs.event} />);
    const both = pairs.event.detail.players[0].players;
    both.forEach((p) => expect(screen.getAllByText(p.short).length).toBeGreaterThan(0));
  });

  it('a match-play cup, a cancelled event and one with no players yet each say so', async () => {
    const cup = await page('golf-match-play');
    await open(cup);
    expect(screen.getByText(/head-to-head matches/)).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    for (const [state, words] of [['canceled', 'This tournament was cancelled.'], ['scheduled', 'ESPN hasn’t listed the players yet.'], ['final', 'ESPN has no leaderboard for this tournament.']] as const) {
      document.body.innerHTML = '';
      await open({ ...cup, event: { ...cup.event, state, detail: { ...cup.event.detail, format: 'none' } } });
      expect(screen.getByText(words)).toBeTruthy();
    }
  });
});

describe('golf pages', () => {
  it('the front page says it’s over and what’s next', async () => {
    const p = await page('golf-leaderboard');
    reply('sport-board', { sport: 'golf', league: 'pga', leagueName: 'PGA Tour', nav: 'event', date: null, week: null, events: [p.event], next: '2027-01-21T05:00Z', nextName: 'The American Express', fetchedAt: p.fetchedAt, source: 'ESPN' });
    show(<GolfBoard sport={sport} league="pga" date={null} />);
    expect(await screen.findByRole('link', { name: 'The American Express' })).toHaveAttribute('href', '/lenses/sports/golf/schedule?league=pga');
    expect(screen.getByText(/The latest tournament is over/)).toBeTruthy();
  });

  it('the schedule puts what’s coming first, and each opens its leaderboard', async () => {
    const s = await solo<Season>('pga', 'readSeason', [[/dates=2027/, 'golf-season-next'], [/scoreboard/, 'golf-season']]);
    reply('sport-season', { ...s, fetchedAt: '2026-12-23T12:00:00Z', events: [...s.events.filter((e) => e.start < '2026-12'), { id: '401916371', name: 'The American Express', start: '2027-01-21T05:00Z', end: '2027-01-24T05:00Z' }] });
    show(<GolfSchedule sport={sport} league="pga" />);
    const next = await screen.findByRole('link', { name: 'The American Express' });
    expect(next).toHaveAttribute('href', '/lenses/sports/golf/game/401916371?league=pga');
    expect(next.closest('section')!.parentElement!.parentElement).toHaveTextContent(/^Coming upJanuary 2027/);
    expect(screen.getByRole('heading', { name: 'Played' })).toBeTruthy();
  });

  it('a golfer’s page has their season with ranks, and their last tournaments', async () => {
    reply('sport-player', await solo<PlayerPageData>('pga', 'readPlayer', [[/overview/, 'golf-player-overview'], [/athletes/, 'golf-player']], '9478'));
    show(<PlayerPage sport={sport} league="pga" playerId="9478" />);
    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent(/Scottie\s*Scheffler/);
    expect(screen.getAllByText('1st on tour').length).toBeGreaterThan(0);
    const hero = screen.getByRole('row', { name: /Hero World Challenge/ });
    expect(within(hero).getAllByRole('cell').map(text)).toEqual(['1', '−22', '67', '67', '68', '64']);
  });
});
