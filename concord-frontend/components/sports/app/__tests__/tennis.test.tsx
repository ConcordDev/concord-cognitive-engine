import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock('@/lib/lens-kit/api', () => ({ lensCall: h.call }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ isAuthenticated: true, isLoading: false }) }));
vi.mock('@/lib/guest-bridge', () => ({ openGuestAuth: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }), useParams: () => ({}), useSearchParams: () => new URLSearchParams(), usePathname: () => '/lenses/sports',
}));

import { countryColors } from '../shared/countries';
import { FollowsProvider } from '../shared/follows';
import { RankingView } from '../sports/RankingView';
import { sportById } from '../sports/registry';
import { MatchCard, setsOf } from '../sports/tennis/Match';
import { TennisBoard } from '../sports/tennis/TennisBoard';
import { TennisRow } from '../sports/tennis/TennisRow';
import { TennisTournament } from '../sports/tennis/TennisTournament';
import type { TennisEvent, TennisMatch, TennisPage } from '../sports/tennis/types';
import { PlayerPage } from '../team/PlayerPage';
import type { PlayerPageData } from '../team/types';
import type { Board, Ranking } from '../types';
import { solo } from './espn';

const sport = sportById('tennis')!;
const text = (el: Element | null) => el?.textContent?.replace(/\s+/g, ' ') ?? '';
const show = (ui: React.ReactElement) => render(<FollowsProvider>{ui}</FollowsProvider>);
const reply = (name: string, result: unknown, teams: unknown[] = []) => h.call.mockImplementation(async (_d: string, n: string) => (n === name ? { ok: true, result } : { ok: true, result: { teams } }));
const day = () => solo<Board>('atp', 'readBoard', [[/scoreboard/, 'tennis-final-day']], '20260712');
const slam = () => solo<TennisPage>('atp', 'readEvent', [[/scoreboard/, 'tennis-major']], '188-2026', '20260705');
const card = (m: TennisMatch) => <MatchCard match={m} sport="tennis" league="atp" />;
beforeEach(() => { h.call.mockReset(); h.call.mockResolvedValue({ ok: true, result: { teams: [] } }); });

describe('a tennis match', () => {
  it('shows games in each set, the tie-breaks and sets won, with the winner on the lit plate', async () => {
    const e = ((await day()).events as unknown as TennisEvent[]).find((x) => x.name === 'Wimbledon')!;
    const final = e.detail.matches.find((m) => m.sides.some((s) => s.name === 'Jannik Sinner'))!;
    const { container } = show(card(final));
    const row = screen.getByRole('row', { name: /Jannik Sinner/ });
    expect(within(row).getAllByRole('cell').map(text)).toEqual(['6 tie-break 7', '7 tie-break 7', '6', '6', '3']);
    expect(container.querySelectorAll('.sb-win')).toHaveLength(1);
    expect(within(row).getAllByRole('link')[0]).toHaveAttribute('href', '/lenses/sports/tennis/player/3623?league=atp');
    expect(text(row)).toContain('seeded 1');
  });

  it('says when it ended early, and shows no score for one that wasn’t played', async () => {
    const { event } = await slam();
    const retired = event.detail.matches.find((m) => m.ending === 'Retired')!;
    const { unmount } = show(card(retired));
    expect(screen.getByText('Retired')).toBeTruthy();
    unmount();
    show(card({ ...retired, ending: 'Walkover', sides: retired.sides.map((s) => ({ ...s, sets: [] })) }));
    expect(screen.getByText('Walkover, not played')).toBeTruthy();
    expect(screen.queryAllByRole('cell')).toHaveLength(0);
  });

  it('gives a deciding tie-break its points, not 1–0', () => {
    const side = (games: number, tiebreak: number) => ({ name: 'A', short: 'A', players: [], seed: null, winner: false, sets: [{ games, tiebreak, won: games === 1 }] });
    expect(setsOf({ sides: [side(1, 10), side(0, 7)] } as unknown as TennisMatch)[0].map((s) => [s.games, s.tiebreak])).toEqual([[10, null], [7, null]]);
    expect(setsOf({ sides: [] } as unknown as TennisMatch)).toEqual([]);
  });

  it('shows a live match as live and a coming one with its time', async () => {
    const m = (await slam()).event.detail.matches[0];
    const { unmount, container } = show(card({ ...m, state: 'live', ending: null, statusText: '2nd Set' }));
    expect(container.querySelector('.sb-live')).toHaveTextContent('2nd Set');
    unmount();
    show(card({ ...m, state: 'scheduled', ending: null, start: '2026-07-05T11:00:00Z', timeTbd: false }));
    expect(screen.queryByText('Finished')).toBeNull();
  });
});

describe('tennis pages', () => {
  it('the day lists each tournament by round, and doubles is a button away', async () => {
    const b = await day(), e = (await slam()).event;
    reply('sport-board', { ...b, events: [{ ...e, detail: { ...e.detail, on: '2026-07-12' } }] });
    show(<TennisBoard sport={sport} league="atp" date="2026-07-12" />);
    expect(await screen.findByRole('heading', { name: 'Wimbledon' })).toBeTruthy();
    expect(screen.getByRole('link', { name: /Every round of Wimbledon/ })).toHaveAttribute('href', '/lenses/sports/tennis/game/188-2026?league=atp&date=2026-07-12');
    const buttons = within(screen.getByRole('group', { name: 'Singles or doubles' })).getAllByRole('button');
    expect(buttons[0]).toHaveAttribute('aria-pressed', 'true');
    const before = screen.getAllByRole('article').map((a) => a.getAttribute('aria-label'));
    fireEvent.click(buttons[1]);
    expect(screen.getAllByRole('article').map((a) => a.getAttribute('aria-label'))).not.toEqual(before);
  });

  it('a tournament goes from the final back, with the champion on top and qualifying folded away', async () => {
    const page = await slam();
    const first = page.event.detail.matches.find((m) => m.draw === 'mens-singles')!;
    page.event.detail.matches.push(...Array.from({ length: 8 }, (_, i) => ({ ...first, id: `x${i}`, round: 'Final' })));
    reply('sport-event', page);
    show(<TennisTournament sport={sport} league="atp" eventId="188-2026" date="2026-07-05" />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Wimbledon' })).toBeTruthy();
    expect(h.call).toHaveBeenCalledWith('sports', 'sport-event', expect.objectContaining({ eventId: '188-2026', date: '2026-07-05' }));
    expect(screen.getAllByRole('heading', { level: 2 })[0]).toHaveTextContent('Final');
    expect(screen.getByText('Champion').parentElement).toHaveTextContent('Jannik Sinner');
    expect(screen.getByText('Qualifying').closest('details')).not.toHaveAttribute('open');
    const more = screen.getAllByRole('button', { name: /Show all/ })[0], shown = screen.getAllByRole('article').length;
    fireEvent.click(more);
    expect(screen.getAllByRole('article').length).toBeGreaterThan(shown);
  });

  it('the summary card keeps to a few matches, yours first', async () => {
    const e = ((await day()).events as unknown as TennisEvent[]).find((x) => x.name === 'Wimbledon')!;
    const mine = e.detail.matches.at(-1)!, id = mine.sides[0].players[0].id!;
    h.call.mockResolvedValue({ ok: true, result: { teams: [{ league: 'atp', id: 'f1', teamId: id, name: 'Mine', kind: 'player' }] } });
    show(<TennisRow event={e} />);
    await waitFor(() => expect(screen.getAllByRole('article')[0]).toHaveAttribute('aria-label', expect.stringContaining(mine.sides[0].name)));
    expect(screen.getAllByRole('article').length).toBeLessThanOrEqual(4);
  });

  it('ranks the tour, with the players you follow on top', async () => {
    const r = await solo<Ranking>('atp', 'readRanking', [[/rankings/, 'tennis-rankings']]);
    const row = r.rows[1];
    r.rows[0].moved = -2; row.moved = 3;
    r.rows.push(...Array.from({ length: 60 }, (_, i) => ({ ...row, id: `9${i}`, name: `Player ${i}`, rank: 100 + i })));
    reply('sport-ranking', r, [{ league: 'atp', id: 'f1', teamId: row.id, name: row.name, kind: 'player' }]);
    show(<RankingView sport={sport} league="atp" />);
    expect(await screen.findByText('Players you follow')).toBeTruthy();
    expect(screen.getAllByRole('link', { name: new RegExp(row.name) })).toHaveLength(2);
    expect(screen.queryByText('Player 59')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Show all/ }));
    expect(screen.getByText('Player 59')).toBeTruthy();
  });

  it('a player’s page has their ranking and matches, in their country’s colours', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-07-13T12:00:00Z') });
    const p = await solo<PlayerPageData>('atp', 'readPlayer', [[/athletes/, 'tennis-player'], [/rankings/, 'tennis-rankings'], [/scoreboard/, 'tennis-final-day']], '3623');
    vi.useRealTimers();
    reply('sport-player', p);
    show(<PlayerPage sport={sport} league="atp" playerId="3623" />);
    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent(/Jannik\s*Sinner/);
    expect(screen.getByText('World ranking')).toBeTruthy();
    const list = screen.getByRole('region', { name: 'Recent matches' });
    expect(text(list)).toContain('Won');
    expect(text(list)).toMatch(/6–7 7–6 6–3 6–4/);
    expect(within(list).getByRole('link', { name: 'Wimbledon' })).toHaveAttribute('href', expect.stringContaining('/tennis/game/188-2026?league=atp&date=2026-07-'));
  });

  it('knows countries by their flag, and has no colours for one it doesn’t', () => {
    expect(countryColors('https://a.espncdn.com/i/teamlogos/countries/500/ita.png')?.[0]).toBe('008c45');
    expect(countryColors('https://a.espncdn.com/i/teamlogos/countries/500/zzz.png')).toBeNull();
    expect(countryColors(null)).toBeNull();
  });
});
