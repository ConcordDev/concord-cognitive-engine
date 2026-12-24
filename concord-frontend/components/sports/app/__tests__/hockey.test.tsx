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
import { HockeyBoard } from '../sports/hockey/HockeyBoard';
import { HockeyGame } from '../sports/hockey/HockeyGame';
import type { HockeyDetail, HockeyPage } from '../sports/hockey/types';
import { sportById } from '../sports/registry';
import { board, gamePage } from './espn';

const sport = sportById('hockey')!;
const show = (ui: React.ReactElement) => render(<FollowsProvider>{ui}</FollowsProvider>);
const reply = (name: string, result: unknown) => h.call.mockImplementation(async (_d: string, n: string) => (n === name ? { ok: true, result } : { ok: true, result: { teams: [] } }));
const section = (name: string) => screen.getByRole('heading', { name }).closest('section') as HTMLElement;
beforeEach(() => h.call.mockReset());

describe('the hockey board', () => {
  const open = async (name: string) => { reply('sport-board', board<HockeyDetail>(name, 'nhl')); show(<HockeyBoard sport={sport} league="nhl" date={null} />); await screen.findAllByRole('table'); };

  it('scores by period with overtime and the shootout, and says shots and goalies in words', async () => {
    await open('nhl-board-final');
    const table = screen.getByRole('table', { name: /Goals by period, .*Winnipeg Jets at Nashville Predators/ });
    expect(within(table).getAllByRole('columnheader').map((c) => c.textContent)).toEqual(['Team', '1', '2', '3', 'OT', 'SO', 'Total']);
    expect(screen.getByText('Shots: WPG 39, NSH 31')).toBeInTheDocument();
    expect(screen.getByText('Winning goalie: S. Skinner (WPG) 29 saves, .935')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /game page/ })).toHaveLength(3);
  });

  it('before the game it says who’s expected in goal, and no shots', async () => {
    await open('nhl-board-pre');
    expect(screen.getByText('Expected in goal: J. Markstrom (FLA)')).toBeInTheDocument();
    expect(screen.queryByText(/^Shots/)).toBeNull();
  });

  it('a postponed game is just that', async () => {
    await open('nhl-board-postponed');
    expect(screen.getByText('Postponed')).toBeInTheDocument();
    expect(screen.queryByText(/goalie|in goal|Shots/)).toBeNull();
  });
});

describe('the hockey game page', () => {
  const open = async (page = gamePage<HockeyPage>('nhl-summary-shootout', 'nhl')) => { reply('sport-event', page); show(<HockeyGame sport={sport} league="nhl" eventId="401892989" />); await screen.findByRole('heading', { name: /Winnipeg Jets at Nashville Predators/ }); };

  it('has goals with assists linked to each player, the shootout, penalties and three stars', async () => {
    await open();
    const goals = within(section('Goals')).getAllByRole('listitem');
    expect(goals).toHaveLength(4);
    expect(goals[0]).toHaveTextContent('1st 3:55WPGKyle Connor (27) Power playAssists: Josh Morrissey (13), Mark Scheifele (30)1–0');
    expect(goals[2]).toHaveTextContent('Unassisted');
    expect(within(goals[0]).getByRole('link', { name: 'Kyle Connor' })).toHaveAttribute('href', '/lenses/sports/hockey/team/28/player/3899952?league=nhl');
    expect(within(section('Shootout')).getAllByText('Scored')).toHaveLength(1);
    expect(within(section('Penalties')).getAllByRole('listitem')[0]).toHaveTextContent('1st 3:08NSHAdam Edstrom: High-sticking on Mark Scheifele2 min');
    expect(screen.getByText('Three stars')).toBeInTheDocument();
  });

  it('shows one team’s skaters and goalies at a time', async () => {
    await open();
    expect(screen.getByRole('table', { name: 'Goalies' })).toHaveTextContent('Stuart Skinner');
    fireEvent.click(within(screen.getByRole('group', { name: 'Team' })).getByRole('button', { name: 'Predators' }));
    expect(screen.getByRole('table', { name: 'Goalies' })).toHaveTextContent('Juuse Saros');
    expect(screen.getByRole('table', { name: 'Team stats' })).toHaveTextContent(/39Shots on goal31/);
  });

  it('play by play starts with shots, goals and penalties, and can show everything', async () => {
    await open();
    const plays = section('Play by play');
    expect(plays).not.toHaveTextContent('Game End');
    fireEvent.click(within(plays).getByRole('checkbox'));
    expect(plays).toHaveTextContent('Game End');
    fireEvent.click(within(plays).getByRole('button', { name: 'Show earlier plays' }));
    expect(within(plays).getAllByRole('listitem').length).toBeGreaterThan(30);
  });

  it('before the game there are no empty sections', async () => {
    const p = gamePage<HockeyPage>('nhl-summary-shootout', 'nhl');
    await open({ ...p, goals: [], shootout: [], penalties: [], plays: [], stars: [], teamStats: [], box: { away: null, home: null } });
    expect(screen.queryAllByRole('heading', { level: 2 }).map((x) => x.textContent)).toEqual(['Score by period']);
  });
});
