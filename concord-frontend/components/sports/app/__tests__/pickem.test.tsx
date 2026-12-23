/** Pick'em screens, with games as the server's own code shapes them from recorded ESPN replies. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { board, solo } from './espn'; // first: it stands in for the server's network guard
import { gamesIn } from '../../../../../server/lib/sports/pickem.js';
import { FollowsProvider } from '../shared/follows';
import { sportById } from '../sports/registry';
import { PickBoard } from '../picks/PickBoard';
import { PicksHome } from '../picks/PicksHome';
import type { Pick, PickGame } from '../picks/types';

const h = vi.hoisted(() => ({ call: vi.fn(), signedIn: true, query: new URLSearchParams(), push: vi.fn(), replace: vi.fn(), auth: vi.fn() }));
vi.mock('@/lib/lens-kit/api', () => ({ lensCall: h.call }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ isAuthenticated: h.signedIn, isLoading: false }) }));
vi.mock('@/lib/guest-bridge', () => ({ openGuestAuth: h.auth }));
const router = { push: h.push, replace: h.replace };
vi.mock('next/navigation', () => ({ useSearchParams: () => h.query, useRouter: () => router, usePathname: () => '/lenses/sports' }));

type Reply = { ok: boolean; result?: unknown; error?: string };
let replies: Record<string, Reply | ((p: Record<string, unknown>) => Reply | Promise<Reply>)>;
const none = { won: 0, lost: 0, off: 0, waiting: 0, rate: null };
const mine = (picks: Partial<Pick>[] = [], record: object = {}, more: object = {}) => ({ ok: true, result: { picks, record: { ...none, sports: [], ...record }, unanswered: 0, typed: 0, fetchedAt: '2026-12-23T12:00:00Z', ...more } });
const show = (ui: ReactNode) => render(<FollowsProvider>{ui}</FollowsProvider>);
const sent = (name: string) => h.call.mock.calls.filter((c) => c[1] === name).map((c) => c[2]);

beforeEach(() => {
  Object.assign(h, { signedIn: true, query: new URLSearchParams() });
  [h.call, h.push, h.replace, h.auth].forEach((f) => f.mockReset());
  replies = { 'pickem-mine': mine(), 'pickem-groups': { ok: true, result: { groups: [] } } };
  h.call.mockImplementation(async (_d: string, name: string, p: Record<string, unknown>) => {
    const r = replies[name];
    return typeof r === 'function' ? r(p) : r || { ok: true, result: { teams: [] } };
  });
});
afterEach(() => { vi.useRealTimers(); });

const later = (games: PickGame[]) => games.map((g) => ({ ...g, state: 'scheduled' as const, start: '2099-01-01T18:00:00.000Z', open: true, result: null, choices: g.choices.map((c) => ({ ...c, score: null })) }));
const nba = (): PickGame[] => board('nba-board-final', 'nba').events.flatMap((e) => gamesIn(e));
const soccer = (): PickGame[] => board('soccer-board', 'eng.1').events.flatMap((e) => gamesIn(e));
const serve = (games: PickGame[], more = {}) => { replies['pickem-board'] = { ok: true, result: { date: '2026-12-21', week: null, weeks: [], next: null, nextName: null, games, fetchedAt: '2026-12-23T12:00:00Z', ...more } }; };
const page = (sport = 'basketball', league = 'nba') => show(<PickBoard sport={sportById(sport)!} league={league} date={null} />);
const cards = async () => screen.findAllByRole('article');

describe('a sport’s pick’em page', () => {
  it('shows a pick at once, sends the real game, and takes it back on a second tap', async () => {
    const games = later(nba()); serve(games);
    let answer: (r: Reply) => void = () => {};
    replies['pickem-pick'] = () => new Promise((r) => { answer = r; });
    page();
    const g = games[0], card = (await cards())[0];
    const button = within(card).getByRole('button', { name: new RegExp(g.choices[0].short) });
    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(`1 of ${games.length} picked.`)).toBeInTheDocument();
    expect(sent('pickem-pick')[0]).toEqual({ league: 'nba', eventId: g.eventId, on: g.on, choice: g.choices[0].id });
    await act(async () => answer({ ok: true, result: {} }));
    fireEvent.click(button);
    expect(sent('pickem-pick')[1]).toMatchObject({ choice: null });
    expect(button).toHaveAttribute('aria-pressed', 'false');
    await act(async () => answer({ ok: true, result: {} }));
  });

  it('puts the choice back and says why when the server refuses', async () => {
    serve(later(nba()));
    replies['pickem-pick'] = { ok: false, error: 'That game has started, so picks are closed.' };
    page();
    const button = within((await cards())[0]).getAllByRole('button')[0];
    fireEvent.click(button);
    expect(await screen.findByRole('alert')).toHaveTextContent('picks are closed');
    expect(button).toHaveAttribute('aria-pressed', 'false');
  });

  it('after the start: no buttons, the score, and how the pick did', async () => {
    const games = nba(), g = games[0]; serve(games);
    replies['pickem-mine'] = mine([{ id: 'p', key: g.key, choice: g.result!.winner!, result: 'won', start: g.start }]);
    page();
    const card = (await cards())[0];
    expect(within(card).queryAllByRole('button')).toHaveLength(0);
    expect(await within(card).findByText('Your pick')).toBeInTheDocument();
    expect(within(card).getByText('Right')).toBeInTheDocument();
    expect(within(card).getByText(g.result!.answer!)).toBeInTheDocument();
    expect(within((await cards())[1]).getByText(/You didn’t pick/)).toBeInTheDocument();
  });

  it('closes by the clock even while the page still has the old list', async () => {
    serve(later(nba()).map((g) => ({ ...g, start: '2020-01-01T00:00:00.000Z' })));
    page();
    expect(within((await cards())[0]).queryAllByRole('button')).toHaveLength(0);
  });

  it('soccer offers the home side, the away side and a draw', async () => {
    serve(later(soccer())); page('soccer', 'eng.1');
    const names = within((await cards())[0]).getAllByRole('button').map((b) => b.textContent);
    expect(names).toHaveLength(3); expect(names[2]).toBe('Draw');
  });

  it('golf is searched, not listed', async () => {
    const event = (await solo<{ event: object }>('pga', 'readEvent', [[/golf\/leaderboard/, 'golf-leaderboard'], [/scoreboard/, 'golf-cards']], '401811941')).event;
    // The recording is trimmed to a few players; a real field has about 150.
    const [g] = later(gamesIn(event));
    serve([{ ...g, choices: [...Array.from({ length: 20 }, (_, i) => ({ ...g.choices[0], id: `9${i}`, name: `Player ${i}`, short: `Player ${i}` })), ...g.choices] }]); replies['pickem-pick'] = { ok: true, result: {} };
    page('golf', 'pga');
    const card = (await cards())[0];
    expect(within(card).getAllByRole('button')).toHaveLength(13);
    fireEvent.click(within(card).getByRole('button', { name: /Show all/ }));
    expect(within(card).getAllByRole('button').length).toBeGreaterThan(20);
    fireEvent.change(within(card).getByRole('searchbox'), { target: { value: 'mcilroy' } });
    fireEvent.click(within(card).getByRole('button', { name: /Rory McIlroy/ }));
    expect(sent('pickem-pick')[0]).toMatchObject({ choice: '3470' });
    fireEvent.change(within(card).getByRole('searchbox'), { target: { value: 'nobody' } });
    expect(within(card).getByText(/No one called/)).toBeInTheDocument();
    await act(async () => {});
  });

  it('signed out, the games are there and a tap asks for an account', async () => {
    h.signedIn = false; serve(later(nba())); page();
    fireEvent.click(within((await cards())[0]).getAllByRole('button')[0]);
    expect(h.auth).toHaveBeenCalled();
    expect(sent('pickem-pick')).toHaveLength(0); expect(sent('pickem-mine')).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Sign in to pick' })).toBeInTheDocument();
  });

  it('says when play starts again', async () => {
    serve([], { next: '2027-01-21T18:00:00Z', nextName: 'The American Express' }); page('golf', 'pga');
    expect(await screen.findByText(/The American Express starts/)).toBeInTheDocument();
  });
});

const past = (over: Partial<Pick>): Partial<Pick> => ({ id: 'a', key: 'nba:1', sport: 'basketball', league: 'nba', eventId: '1', on: '2026-12-21', title: 'Knicks at Celtics', start: '2026-12-21T00:00:00Z', choiceName: 'Knicks', logo: null, result: 'won', answer: 'Knicks won 100–90', why: null, ...over });

describe('pick’em home', () => {
  it('one record across sports, with what is waiting apart from the results', async () => {
    replies['pickem-mine'] = mine(
      [past({ id: 'w', key: 'nfl:2', sport: 'football', league: 'ncaaf', title: 'Navy at Army', choiceName: 'Army', start: '2099-01-01T00:00:00Z', result: 'pending', answer: null }), past({}), past({ id: 'v', key: 'eng.1:3', result: 'void', why: 'Postponed', answer: null })],
      { won: 1, lost: 1, off: 1, waiting: 1, rate: 50, sports: [{ ...none, sport: 'basketball', won: 1, lost: 1, rate: 50 }] }, { typed: 2, unanswered: 1 });
    show(<PicksHome />);
    expect(await screen.findByRole('region', { name: 'Your record' })).toHaveTextContent('1right pickof 2, 50%');
    expect(screen.getByText(/College football/)).toBeInTheDocument();
    expect(screen.getByText('Not started')).toBeInTheDocument();
    expect(screen.getByText('Doesn’t count: postponed')).toBeInTheDocument();
    expect(screen.getByText(/ESPN didn’t answer for 1 game/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Fan hub' })).toHaveAttribute('href', '/lenses/sports?view=more&tool=fan');
    expect(screen.getByRole('link', { name: 'Golf' })).toHaveAttribute('href', '/lenses/sports/golf/picks');
  });

  it('starts a group for one sport, and looks a code up', async () => {
    replies['pickem-group-create'] = { ok: true, result: { group: { id: 'pg_1' } } };
    show(<PicksHome />);
    fireEvent.change(await screen.findByLabelText('Group name'), { target: { value: 'Pals' } });
    fireEvent.change(screen.getByLabelText('Which sport'), { target: { value: 'hockey' } });
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(h.push).toHaveBeenCalledWith('/lenses/sports?view=picks&group=pg_1'));
    expect(sent('pickem-group-create')[0]).toEqual({ name: 'Pals', sport: 'hockey' });
    fireEvent.change(screen.getByLabelText('Group code'), { target: { value: ' ABC ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Look it up' }));
    expect(h.push).toHaveBeenLastCalledWith('/lenses/sports?view=picks&join=ABC');
  });

  it('an invite names the group before anything is joined', async () => {
    h.query = new URLSearchParams('view=picks&join=ABC');
    replies['pickem-group-join'] = (p) => ({ ok: true, result: { group: { id: 'pg_1', name: 'Pals', sport: null, members: 3 }, member: !p.look } });
    show(<PicksHome />);
    expect(await screen.findByRole('heading', { name: 'Join Pals?' })).toBeInTheDocument();
    expect(sent('pickem-group-join')).toEqual([{ code: 'ABC', look: true }]);
    fireEvent.click(screen.getByRole('button', { name: 'Join group' }));
    await waitFor(() => expect(h.replace).toHaveBeenCalledWith('/lenses/sports?view=picks&group=pg_1'));
  });

  it('a wrong code says so, and signed out it asks for an account first', async () => {
    h.query = new URLSearchParams('view=picks&join=NOPE');
    replies['pickem-group-join'] = { ok: false, error: 'No group has that code.' };
    const { unmount } = show(<PicksHome />);
    expect(await screen.findByRole('alert')).toHaveTextContent('No group has that code.');
    unmount(); h.signedIn = false; show(<PicksHome />);
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in to join' }));
    expect(h.auth).toHaveBeenCalled();
  });
});

describe('a group', () => {
  const row = (id: number, name: string, place: number, won: number, over = {}) => ({ ...none, id, name, place, tied: false, me: false, owner: false, won, week: { ...none, won: 1, lost: 2 }, ...over });
  const group = { id: 'pg_1', name: 'Pals', sport: 'basketball', members: 2, owner: true, createdAt: '', code: 'ABCDEFGHJK', unanswered: 0, fetchedAt: '2026-12-23T12:00:00Z',
    table: [row(1, 'bo', 1, 5), row(0, 'ann', 2, 3, { me: true, owner: true })],
    games: [{ key: 'nba:1', sport: 'basketball', league: 'nba', title: 'Knicks at Celtics', about: null, start: '2026-12-21T00:00:00Z', answer: 'Knicks won 100–90', why: null, picks: [{ name: 'bo', choiceName: 'Knicks', logo: null, result: 'won' }, { name: 'ann', choiceName: 'Celtics', logo: null, result: 'lost' }] }] };
  beforeEach(() => { h.query = new URLSearchParams('view=picks&group=pg_1'); replies['pickem-group'] = { ok: true, result: group }; replies['pickem-group-leave'] = { ok: true, result: {} }; });

  it('shows the table, everyone’s started picks and the invite link', async () => {
    show(<PicksHome />);
    const rows = within(await screen.findByRole('table')).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('1bo50'); expect(rows[2]).toHaveTextContent('ann (you)');
    expect(screen.getByText('Wrong', { selector: '.sb-outcome' })).toBeInTheDocument();
    expect((screen.getByLabelText('Invite link') as HTMLInputElement).value).toMatch(/\/lenses\/sports\?view=picks&join=ABCDEFGHJK$/);
    expect(screen.getByRole('link', { name: 'Make your picks' })).toHaveAttribute('href', '/lenses/sports/basketball/picks');
  });

  it('asks before removing someone or leaving', async () => {
    show(<PicksHome />);
    fireEvent.click(await screen.findByRole('button', { name: 'Remove someone' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove bo' }));
    expect(sent('pickem-group-leave')).toHaveLength(0);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Remove' })));
    expect(sent('pickem-group-leave')[0]).toEqual({ groupId: 'pg_1', remove: 1, name: 'bo' });
    fireEvent.click(screen.getByRole('button', { name: 'Leave group' }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Leave' })));
    expect(sent('pickem-group-leave')[1]).toEqual({ groupId: 'pg_1' });
    expect(h.push).toHaveBeenCalledWith('/lenses/sports?view=picks');
  });
});
