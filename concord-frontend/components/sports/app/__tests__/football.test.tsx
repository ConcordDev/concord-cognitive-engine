import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ call: vi.fn(), push: vi.fn(), query: new URLSearchParams() }));
vi.mock('@/lib/lens-kit/api', () => ({ lensCall: h.call }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ isAuthenticated: true, isLoading: false }) }));
vi.mock('@/lib/guest-bridge', () => ({ openGuestAuth: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: h.push }), useParams: () => ({ sport: 'football' }), useSearchParams: () => h.query, usePathname: () => '/lenses/sports',
}));

import { SportRoute } from '../SportRoute';
import { FollowsProvider } from '../shared/follows';
import { FootballBoard, weekSections } from '../sports/football/FootballBoard';
import { FootballGame } from '../sports/football/FootballGame';
import { fieldPosition, situationWords } from '../sports/football/Field';
import { sportById } from '../sports/registry';
import type { FieldSituation, FootballDetail, FootballPage } from '../sports/football/types';
import type { Board } from '../types';
import { board, gamePage } from './espn';

const sport = sportById('football')!;
const show = (ui: React.ReactElement) => render(<FollowsProvider>{ui}</FollowsProvider>);
const week = (extra: Partial<Board<FootballDetail>> = {}): Board<FootballDetail> => ({
  ...board<FootballDetail>('nfl-board-week', 'nfl'), week: 15, weekKey: '2026-2-15', byes: ['Jets'],
  weeks: [
    { key: '2026-2-14', label: 'Week 14', part: 'Regular Season', dates: 'Dec 9-15' },
    { key: '2026-2-15', label: 'Week 15', part: 'Regular Season', dates: 'Dec 16-22' },
    { key: '2026-3-1', label: 'Wild Card', part: 'Postseason', dates: 'Jan 13-19' },
  ], ...extra,
});
const reply = (name: string, result: unknown) => h.call.mockImplementation(async (_d: string, n: string) => (n === name ? { ok: true, result } : { ok: true, result: { teams: [] } }));
const cells = (row: HTMLElement) => within(row).getAllByRole('cell').map((c) => c.textContent);

beforeEach(() => { h.call.mockReset(); h.push.mockReset(); h.query = new URLSearchParams(); });

describe('the football board', () => {
  it('scores by quarter, puts the ball on the field and says it in words', async () => {
    reply('sport-board', week());
    show(<FootballBoard sport={sport} league="nfl" date={null} />);
    const table = await screen.findByRole('table', { name: /Buffalo Bills at Kansas City Chiefs/ });
    expect(cells(within(table).getAllByRole('row')[1])).toEqual(['7', '3', '7', '', '17']);
    expect(screen.getByRole('img', { name: 'The ball is on the field: Bills ball, 3rd & 4 at KC 22' })).toBeInTheDocument();
    expect(screen.getByText('Timeouts left: BUF 3, KC 2')).toBeInTheDocument();
    expect(screen.getByText('Rushing: I. Pacheco (KC) 14 CAR, 71 YDS, 1 TD')).toBeInTheDocument();
    expect(screen.getByText(/^Passing this season: J. Love/)).toBeInTheDocument();
    expect(screen.getByText('Not playing this week: Jets')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /game page/ })).toHaveLength(3);
  });

  it('puts live games first, then days to come, then days played', () => {
    const s = weekSections(week().events);
    expect(s.map((x) => x.games[0].state)).toEqual(['live', 'scheduled', 'final']);
    expect(s[0].title).toBe('On now');
  });

  it('moves a week at a time, jumps to any week, and stops at the ends', async () => {
    reply('sport-board', week());
    const v = show(<FootballBoard sport={sport} league="nfl" date={null} />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Week 15' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Week before' }));
    expect(h.push).toHaveBeenLastCalledWith('/lenses/sports/football?league=nfl&week=2026-2-14', { scroll: false });
    fireEvent.change(screen.getByRole('combobox', { name: 'Go to a week' }), { target: { value: '2026-3-1' } });
    expect(h.push).toHaveBeenLastCalledWith('/lenses/sports/football?league=nfl&week=2026-3-1', { scroll: false });

    // The next week is still loading: the picker stays and already names it.
    h.call.mockReturnValue(new Promise(() => {}));
    v.rerender(<FollowsProvider><FootballBoard sport={sport} league="nfl" date={null} week="2026-3-1" /></FollowsProvider>);
    expect(screen.getByRole('heading', { level: 1, name: 'Wild Card' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Week after' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'This week' }));
    expect(h.push).toHaveBeenLastCalledWith('/lenses/sports/football?league=nfl', { scroll: false });
  });

  it('an empty week names itself, and no calendar means no picker', async () => {
    reply('sport-board', week({ events: [] }));
    const v = show(<FootballBoard sport={sport} league="nfl" date={null} week="2026-3-1" />);
    expect(await screen.findByText('ESPN lists no NFL games for Wild Card.')).toBeInTheDocument();
    v.unmount();
    reply('sport-board', week({ weeks: [], weekKey: null }));
    show(<FootballBoard sport={sport} league="nfl" date={null} />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Week 15' })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Choose a week' })).toBeNull();
  });

  it('college can be cut down to the Top 25', async () => {
    const b = week();
    b.events[0] = { ...b.events[0], home: { ...b.events[0].home, rank: 7 } };
    reply('sport-board', b);
    show(<FootballBoard sport={sport} league="ncaaf" date={null} />);
    fireEvent.click(await screen.findByRole('checkbox', { name: /Top 25 only \(1 of 3 games\)/ }));
    expect(screen.getAllByRole('table')).toHaveLength(1);
  });

  it('the address picks the week, and a bad one is ignored', async () => {
    reply('sport-board', week());
    for (const [asked, sent] of [['2026-2-14', { league: 'nfl', week: '2026-2-14' }], ['lots', { league: 'nfl' }]] as const) {
      h.query = new URLSearchParams(`week=${asked}`);
      const v = show(<SportRoute />);
      await waitFor(() => expect(h.call).toHaveBeenCalledWith('sports', 'sport-board', sent));
      v.unmount();
    }
  });
});

describe('the field', () => {
  const s = (o: Partial<FieldSituation>) => ({ spot: null, possession: null, toGo: null, ...o }) as FieldSituation;
  it('sends the visitors right and the home side left, with the line to gain ahead of them', () => {
    expect(fieldPosition(s({ spot: { side: 'home', yard: 22 }, possession: 'away', toGo: 4 }))).toEqual({ ball: 78, line: 82 });
    expect(fieldPosition(s({ spot: { side: 'home', yard: 25 }, possession: 'home', toGo: 10 }))).toEqual({ ball: 75, line: 65 });
    expect(fieldPosition(s({ spot: { side: null, yard: 50 }, possession: 'home', toGo: 10 }))).toEqual({ ball: 50, line: 40 });
  });
  it('draws no line to gain at first and goal, and no ball it can’t place', () => {
    expect(fieldPosition(s({ spot: { side: 'home', yard: 6 }, possession: 'away', toGo: 6 }))).toEqual({ ball: 94, line: null });
    expect(fieldPosition(s({ possession: 'away' }))).toBeNull();
  });
  it('says midfield and leaves out what isn’t known', () => {
    const e = week().events.find((x) => x.state === 'live')!;
    expect(situationWords(e, s({ possession: 'home', down: '1st & 10', spotText: '50' }))).toBe('Chiefs ball, 1st & 10 at midfield');
    expect(situationWords(e, s({ spotText: 'KC 35' }))).toBe('on KC 35');
    expect(situationWords(e, s({}))).toBe('');
  });
});

describe('the football game page', () => {
  const open = async (page = gamePage<FootballPage>('nfl-summary-live', 'nfl')) => {
    reply('sport-event', page);
    show(<FootballGame sport={sport} league="nfl" eventId="401770001" />);
    await screen.findByRole('heading', { name: 'Box score' });
  };

  it('has scoring plays, drives, team stats and each kind of player line', async () => {
    await open();
    expect(screen.getByText('Harrison Butker 41 Yd Field Goal')).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Passing' })).toHaveTextContent('Josh Allen');
    fireEvent.click(within(screen.getByRole('group', { name: 'Team' })).getByRole('button', { name: 'Chiefs' }));
    expect(screen.getByRole('table', { name: 'Passing' })).toHaveTextContent('Patrick Mahomes');
    expect(screen.getByRole('table', { name: 'Team stats' })).toHaveTextContent('Time of possession');
    expect(screen.getByRole('img', { name: /Bills ball, 3rd & 4 at KC 22/ })).toBeInTheDocument();
    expect(screen.getByText('Last play:')).toBeInTheDocument();
  });

  it('lists the newest drive first and open, and can show scoring drives only', async () => {
    await open();
    const drives = () => [...document.querySelectorAll<HTMLDetailsElement>('details.sb-drive')];
    expect(drives().map((d) => d.open)).toEqual([true, false, false]);
    expect(drives()[0]).toHaveTextContent('In progress');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Scoring drives only' }));
    expect(drives()).toHaveLength(1);
    expect(drives()[0]).toHaveTextContent('Touchdown');
  });

  it('says when one team has no box score', async () => {
    const p = gamePage<FootballPage>('nfl-summary-live', 'nfl');
    await open({ ...p, box: { ...p.box, away: null }, drives: p.drives.map((d) => ({ ...d, scored: false })) });
    expect(screen.getByText('ESPN has no box score for Buffalo Bills yet.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Scoring drives only' }));
    expect(screen.getByText('No scoring drives yet.')).toBeInTheDocument();
  });
});
