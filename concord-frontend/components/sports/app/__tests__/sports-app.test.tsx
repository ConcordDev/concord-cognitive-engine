import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  call: vi.fn(), push: vi.fn(), guest: vi.fn(),
  auth: { isAuthenticated: true, isLoading: false },
  params: {} as Record<string, unknown>, query: new URLSearchParams(),
}));
vi.mock('@/lib/lens-kit/api', () => ({ lensCall: h.call }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => h.auth }));
vi.mock('@/lib/guest-bridge', () => ({ openGuestAuth: h.guest }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: h.push }), useParams: () => h.params, useSearchParams: () => h.query, usePathname: () => '/lenses/sports',
}));

import { SportRoute } from '../SportRoute';
import { NumberPlate } from '../shared/NumberPlate';
import { FollowsProvider } from '../shared/follows';
import { FollowButton } from '../shared/FollowButton';
import { SportBar } from '../shell/SportBar';
import { SportsHome } from '../home/SportsHome';
import { BasketballBoard } from '../sports/basketball/BasketballBoard';
import { BasketballGame } from '../sports/basketball/BasketballGame';
import { BaseballBoard } from '../sports/baseball/BaseballBoard';
import { BaseballGame } from '../sports/baseball/BaseballGame';
import { SimpleBoard } from '../sports/simple/SimpleBoard';
import { SimpleRow } from '../sports/simple/SimpleRow';
import { Bases } from '../sports/baseball/BaseballRow';
import { sportById } from '../sports/registry';
import type { Board, Follow } from '../types';
import { board, gamePage } from './espn';

type Reply = { ok: boolean; result?: unknown; error?: string };
let replies: Record<string, (input: Record<string, unknown>) => Reply>;
const ok = (result: unknown): Reply => ({ ok: true, result });
const show = (ui: React.ReactElement) => render(<FollowsProvider>{ui}</FollowsProvider>);
const calls = (name: string) => h.call.mock.calls.filter((c) => c[1] === name);
const cells = (row: HTMLElement) => within(row).getAllByRole('cell').map((c) => c.textContent);

beforeEach(() => {
  h.call.mockReset(); h.push.mockReset(); h.guest.mockReset();
  h.auth = { isAuthenticated: true, isLoading: false }; h.params = {}; h.query = new URLSearchParams();
  replies = { 'team-list': () => ok({ teams: [] }) };
  h.call.mockImplementation(async (_d: string, name: string, input = {}) => replies[name]?.(input) ?? { ok: false, error: `no reply set for ${name}` });
});
afterEach(() => { vi.useRealTimers(); });

describe('moving between sports', () => {
  it('the bar lists every sport, links straight to it and marks where you are', () => {
    render(<SportBar current="baseball" />);
    const links = screen.getAllByRole('link');
    expect(links.map((l) => l.textContent)).toEqual(['Home', 'Football', 'Basketball', 'Baseball', 'Hockey', 'Soccer', 'Tennis', 'Golf']);
    expect(links[3]).toHaveAttribute('href', '/lenses/sports/baseball');
    expect(links.filter((l) => l.getAttribute('aria-current')).map((l) => l.textContent)).toEqual(['Baseball']);
  });

  it('an unknown sport or page offers the sports there are', () => {
    h.params = { sport: 'curling' };
    const v = show(<SportRoute />);
    expect(screen.getByRole('heading', { name: /isn’t here yet/ })).toBeInTheDocument();
    expect(within(screen.getByRole('navigation', { name: 'Pick a sport' })).getAllByRole('link')).toHaveLength(7);
    v.unmount();
    h.params = { sport: 'baseball', view: ['nonsense'] };
    show(<SportRoute />);
    expect(screen.getByRole('heading', { name: /no page at that address/ })).toBeInTheDocument();
  });
});

describe('basketball', () => {
  const sport = sportById('basketball')!;
  it('scores by quarter with a total, and lists each team’s high scorer', async () => {
    replies['sport-board'] = () => ok(board('nba-board-final', 'nba'));
    show(<BasketballBoard sport={sport} league="nba" date={null} />);
    const table = await screen.findByRole('table', { name: /Philadelphia 76ers at Charlotte Hornets/ });
    expect(within(table).getAllByRole('columnheader').map((c) => c.textContent)).toEqual(['Team', '1', '2', '3', '4', 'Total']);
    expect(cells(within(table).getAllByRole('row')[1])).toEqual(['30', '25', '16', '25', '96']);
    expect(screen.getByRole('heading', { name: 'Team-high scorers' })).toBeInTheDocument();
  });

  it('adds a column for each overtime', async () => {
    replies['sport-board'] = () => ok(board('nba-board-2ot', 'nba'));
    show(<BasketballBoard sport={sport} league="nba" date={null} />);
    const heads = within(await screen.findByRole('table')).getAllByRole('columnheader').map((c) => c.textContent);
    expect(heads.slice(5)).toEqual(['OT', '2OT', 'Total']);
  });

  it('has a player box score for each team, and play by play', async () => {
    replies['sport-event'] = () => ok(gamePage('nba-summary-final', 'nba'));
    show(<BasketballGame sport={sport} league="nba" eventId="1" />);
    const starters = await screen.findByRole('table', { name: 'Starters' });
    const first = within(starters).getAllByRole('rowheader')[0].textContent;
    const team = within(screen.getByRole('group', { name: 'Team' })).getAllByRole('button');
    fireEvent.click(team[1]);
    expect(team[1]).toHaveAttribute('aria-pressed', 'true');
    expect(within(screen.getByRole('table', { name: 'Starters' })).getAllByRole('rowheader')[0].textContent).not.toBe(first);
    expect(screen.getByRole('heading', { name: 'Play by play' })).toBeInTheDocument();
  });
});

describe('baseball', () => {
  const sport = sportById('baseball')!;
  it('scores by inning with runs, hits and errors, and names the pitchers', async () => {
    replies['sport-board'] = () => ok(board('mlb-board-final', 'mlb'));
    show(<BaseballBoard sport={sport} league="mlb" date={null} />);
    const table = await screen.findByRole('table', { name: /Athletics at Tampa Bay Rays/ });
    expect(within(table).getAllByRole('columnheader').map((c) => c.textContent)).toEqual(['Team', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'R', 'H', 'E']);
    expect(cells(within(table).getAllByRole('row')[1])).toEqual(['0', '0', '0', '0', '0', '1', '0', '0', '0', '1', '4', '0']);
    expect(screen.getByText('Won: Bryan Baker')).toBeInTheDocument();
  });

  it('leaves the hooks empty before the first pitch instead of showing zeros', async () => {
    replies['sport-board'] = () => ok(board('mlb-board-pre', 'mlb'));
    show(<BaseballBoard sport={sport} league="mlb" date={null} />);
    const table = await screen.findByRole('table');
    expect(cells(within(table).getAllByRole('row')[1]).join('')).toBe('');
  });

  it('says who is on base in words', () => {
    render(<Bases s={{ first: true, second: false, third: true, outs: 1, balls: 2, strikes: 1, batter: null, pitcher: null }} />);
    expect(screen.getByRole('img', { name: 'Runner on first and third' })).toBeInTheDocument();
    expect(screen.getByText('1 out, 2–1 count')).toBeInTheDocument();
  });

  it('has batting, pitching and inning by inning on its game page, not basketball’s sections', async () => {
    replies['sport-event'] = () => ok(gamePage('mlb-summary-final', 'mlb'));
    show(<BaseballGame sport={sport} league="mlb" eventId="1" />);
    expect(await screen.findByRole('table', { name: 'Batting' })).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Pitching' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Inning by inning' })).toBeInTheDocument();
    expect(screen.queryByText('Starters')).toBeNull();
  });
});

describe('a sport whose own pages aren’t built yet', () => {
  it('shows real scores without a link to a game page that doesn’t exist', async () => {
    const b = board('nba-board-final', 'nba');
    const lacrosse = { ...sportById('hockey')!, id: 'lacrosse', name: 'Lacrosse', leagues: [{ id: 'pll', name: 'PLL' }], Row: SimpleRow, Board: SimpleBoard, Game: undefined };
    replies['sport-board'] = () => ok({ ...b, sport: 'lacrosse', league: 'pll', events: b.events.map((e) => ({ ...e, sport: 'lacrosse', league: 'pll', detail: null })) });
    show(<SimpleBoard sport={lacrosse} league="pll" date={null} />);
    expect(await screen.findByText('96')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /game page/ })).toBeNull();
  });
});

describe('number plates', () => {
  it('drop only when the number changes, never on first load', () => {
    const v = render(<NumberPlate value={3} />);
    expect(v.getByText('3')).not.toHaveClass('sb-drop');
    v.rerender(<NumberPlate value={3} win />);
    expect(v.getByText('3')).not.toHaveClass('sb-drop');
    v.rerender(<NumberPlate value={4} />);
    expect(v.getByText('4')).toHaveClass('sb-drop');
  });
});

describe('keeping scores fresh', () => {
  const sport = sportById('basketball')!;
  const live = () => board('ncaab-board-live', 'ncaab');
  const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

  it('keeps the last scores up when ESPN stops answering, and says how old they are', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    replies['sport-board'] = () => ok(live());
    show(<BasketballBoard sport={sport} league="ncaab" date={null} />);
    await screen.findByRole('table');
    replies['sport-board'] = () => ({ ok: false, error: 'espn isn\'t answering right now. Try again in a minute.' });
    await tick(30_000);
    expect(screen.getByText(/ESPN isn’t answering\. Last scores from/)).toBeInTheDocument();
    expect(screen.getByRole('table')).toBeInTheDocument();
    replies['sport-board'] = () => ({ ok: false, error: 'Rate limit exceeded. Authenticate for higher limits.' });
    await tick(30_000);
    expect(screen.getByText(/Couldn’t refresh\. Last scores from/)).toBeInTheDocument();
  });

  it('asks every 30 seconds while a game is live, every 5 minutes otherwise, and not in a hidden tab', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let hidden = false;
    const spy = vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
    replies['sport-board'] = () => ok(live());
    show(<BasketballBoard sport={sport} league="ncaab" date={null} />);
    await screen.findByRole('table');
    const n = calls('sport-board').length;
    await tick(30_000);
    expect(calls('sport-board')).toHaveLength(n + 1);
    hidden = true; fireEvent(document, new Event('visibilitychange'));
    await tick(120_000);
    expect(calls('sport-board')).toHaveLength(n + 1);
    replies['sport-board'] = () => ok(board('nba-board-final', 'nba'));
    hidden = false; fireEvent(document, new Event('visibilitychange'));
    await tick(100);
    expect(calls('sport-board')).toHaveLength(n + 2);
    await tick(60_000);
    expect(calls('sport-board')).toHaveLength(n + 2);
    spy.mockRestore();
  });

  it('says why there are no scores at all, and retries', async () => {
    replies['sport-board'] = () => ({ ok: false, error: 'Rate limit exceeded. Authenticate for higher limits.' });
    show(<BasketballBoard sport={sport} league="nba" date={null} />);
    expect(await screen.findByText(/Too many requests in the last minute/)).toBeInTheDocument();
    replies['sport-board'] = () => ok(board('nba-board-final', 'nba'));
    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect((await screen.findAllByRole('table')).length).toBe(2);
  });
});

describe('following', () => {
  const knicks = { id: '18', name: 'New York Knicks' };
  it('saves the team, and says so when it doesn’t save', async () => {
    let saved: Follow[] = [];
    replies['team-list'] = () => ok({ teams: saved });
    replies['team-follow'] = () => ({ ok: false, error: 'storage is full' });
    show(<FollowButton league="nba" team={knicks} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Follow New York Knicks' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('storage is full');
    expect(screen.getByRole('button', { name: 'Follow New York Knicks' })).toHaveAttribute('aria-pressed', 'false');

    replies['team-follow'] = (i) => { saved = [{ id: 'f1', name: knicks.name, league: 'nba', teamId: String(i.teamId) }]; return ok({}); };
    fireEvent.click(screen.getByRole('button', { name: 'Follow New York Knicks' }));
    expect(await screen.findByRole('button', { name: 'Unfollow New York Knicks' })).toBeInTheDocument();
    expect(calls('team-follow').at(-1)?.[2]).toMatchObject({ league: 'nba', teamId: '18', following: true });
  });

  it('asks a signed-out visitor to sign in instead of failing', async () => {
    h.auth = { isAuthenticated: false, isLoading: false };
    show(<FollowButton league="nba" team={knicks} />);
    fireEvent.click(await screen.findByRole('button', { name: /Sign in to follow/ }));
    expect(h.guest).toHaveBeenCalled();
    expect(calls('team-follow')).toHaveLength(0);
  });

  it('puts the teams you follow first on a sport’s own board', async () => {
    const b = board('nba-board-final', 'nba') as Board;
    const last = b.events[b.events.length - 1];
    replies['sport-board'] = () => ok(b);
    replies['team-list'] = () => ok({ teams: [{ id: 'f', name: last.home.name, league: 'nba', teamId: last.home.id }] });
    show(<BasketballBoard sport={sportById('basketball')!} league="nba" date={null} />);
    await waitFor(() => expect(screen.getAllByRole('table')[0]).toHaveAccessibleName(new RegExp(last.home.name)));
  });
});

describe('sports home', () => {
  const now = { sports: [{ id: 'basketball', name: 'Basketball', live: 3, today: 9, nextStart: null }, { id: 'baseball', name: 'Baseball', live: 0, today: 0, nextStart: '2027-02-19T18:05:00Z' }, { id: 'hockey', name: 'Hockey', live: null, today: null, nextStart: null }] };
  it('says what’s on in each sport, and shows signed-out visitors every score', async () => {
    h.auth = { isAuthenticated: false, isLoading: false };
    replies['sport-catalog'] = () => ok(now);
    replies['all-scores'] = () => ok({ date: '2026-12-22', tz: 'UTC', fetchedAt: '2026-12-22T17:00:00Z', failed: [{ league: 'nhl', name: 'NHL' }], groups: [{ sport: 'basketball', league: 'nba', leagueName: 'NBA', events: board('nba-board-final', 'nba').events }] });
    show(<SportsHome />);
    expect(await screen.findByText('3 live')).toBeInTheDocument();
    expect(screen.getByText(/^Next: /)).toBeInTheDocument();
    expect(screen.getByText('Scores unavailable')).toBeInTheDocument();
    expect((await screen.findAllByRole('table')).length).toBe(2);
    expect(screen.getByText(/Missing right now because ESPN didn’t answer: NHL/)).toBeInTheDocument();
    expect(calls('today')).toHaveLength(0);
  });

  it('asks who you follow until you follow someone', async () => {
    replies['sport-catalog'] = () => ok(now);
    show(<SportsHome />);
    expect(await screen.findByRole('heading', { name: 'Who do you follow?' })).toBeInTheDocument();
  });

  it('draws each followed game the way its own sport keeps score, and offers to match an old follow', async () => {
    replies['sport-catalog'] = () => ok(now);
    replies['team-list'] = () => ok({ teams: [{ id: 'a', name: 'New York Knicks', league: 'nba', teamId: '18' }, { id: 'b', name: 'my sox', league: 'mlb' }] });
    replies.today = () => ok({ date: '2026-12-22', tz: 'UTC', fetchedAt: '2026-12-22T17:00:00Z', failed: [], next: [], follows: [], unmatched: [{ id: 'b', name: 'my sox', league: 'mlb' }], events: [board('nba-board-final', 'nba').events[1], board('mlb-board-final', 'mlb').events[0]] });
    show(<SportsHome />);
    const tables = await screen.findAllByRole('table');
    expect(tables.map((t) => within(t).getAllByRole('columnheader').at(-1)?.textContent)).toEqual(['Total', 'E']);
    expect(screen.getByText(/my sox/)).toBeInTheDocument();
  });
});
