import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock('@/lib/lens-kit/api', () => ({ lensCall: h.call }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ isAuthenticated: true, isLoading: false }) }));
vi.mock('@/lib/guest-bridge', () => ({ openGuestAuth: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }), useParams: () => ({}), useSearchParams: () => new URLSearchParams(), usePathname: () => '/lenses/sports',
}));

import { FollowsProvider } from '../shared/follows';
import { sportById } from '../sports/registry';
import { SoccerBoard } from '../sports/soccer/SoccerBoard';
import { SoccerGame } from '../sports/soccer/SoccerGame';
import { byScorer, SoccerRow } from '../sports/soccer/SoccerRow';
import type { SoccerEvent, SoccerPage } from '../sports/soccer/types';
import { board, gamePage } from './espn';

const sport = sportById('soccer')!;
const text = (el: Element | null) => el?.textContent?.replace(/\s+/g, ' ') ?? '';
const show = (ui: React.ReactElement) => render(<FollowsProvider>{ui}</FollowsProvider>);
const reply = (name: string, result: unknown) => h.call.mockImplementation(async (_d: string, n: string) => (n === name ? { ok: true, result } : { ok: true, result: { teams: [] } }));
const showGame = async (page: SoccerPage) => {
  reply('sport-event', page);
  show(<SoccerGame sport={sport} league={page.event.league} eventId={page.event.id} />);
  await screen.findByRole('heading', { level: 1 });
};
beforeEach(() => h.call.mockReset());

describe('the soccer board', () => {
  it('names the home side first, with who scored and when', async () => {
    const own = (await board('soccer-board', 'eng.1')).events[2] as SoccerEvent;
    render(<SoccerRow event={own} />);
    const panel = screen.getByRole('link', { name: `${own.home.name} v ${own.away.name}, game page` }).closest('article')!;
    expect(text(panel).indexOf(own.home.short!)).toBeLessThan(text(panel).indexOf(own.away.short!));
    expect(text(panel)).toContain("A. Herrero 23' (own goal)");
  });

  it('puts a player who scored twice on one line', () => {
    expect(byScorer([{ side: 'home', name: 'D. Gómez', minute: "36'" }, { side: 'home', name: 'D. Gómez', minute: "59'", how: 'Penalty' }])).toEqual([{ name: 'D. Gómez', times: "36', 59' (penalty)" }]);
  });

  it('shows a shootout beside the score, and a two-leg total', async () => {
    const [pens, leg] = (await board('soccer-board-knockout', 'uefa.champions')).events as SoccerEvent[];
    const { unmount } = render(<SoccerRow event={pens} />);
    expect(screen.getByLabelText('4 in the shootout')).toBeTruthy();
    expect(screen.getByText('Paris Saint-Germain win 4-3 on penalties')).toBeTruthy();
    unmount();
    render(<SoccerRow event={{ ...leg, note: null }} />);
    expect(screen.getByText(/On aggregate: .* 5, .* 3/)).toBeTruthy();
  });

  it('lists the day', async () => {
    reply('sport-board', await board('soccer-board', 'eng.1'));
    show(<SoccerBoard sport={sport} league="eng.1" date={null} />);
    expect(await screen.findAllByRole('article')).toHaveLength(3);
  });
});

describe('the soccer match page', () => {
  it('runs through the match, with the home side on the left', async () => {
    await showGame(await gamePage<SoccerPage>('soccer-summary-red', 'eng.1'));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Brentford v Newcastle United');
    const items = within(screen.getByRole('heading', { name: 'The match' }).closest('section')!).getAllByRole('listitem');
    expect(text(items[0])).toContain("Dango Ouattaraassist Igor Thiago4'1–0");
    expect(items[0].className).toContain('sb-left');
    expect(within(items[1]).getByRole('img', { name: 'Red card' })).toBeTruthy();
    expect(text(items[2])).toContain('Hákon Valdimarssonfor Mikkel Damsgaard');
    expect(items[3].className).toContain('sb-right');
    expect(within(items[0]).getByRole('link').getAttribute('href')).toBe('/lenses/sports/soccer/team/337/player/315530?league=eng.1');
  });

  it('draws both elevens on a pitch and says who came on', async () => {
    const page = await gamePage<SoccerPage>('soccer-summary-red', 'eng.1');
    await showGame(page);
    const pitch = screen.getByRole('list', { name: 'Brentford line-up, 4-2-3-1' });
    expect(within(pitch).getAllByRole('link')).toHaveLength(11);
    expect(within(pitch).getByRole('link', { name: 'Caoimhín Kelleher' }).textContent).toBe('Kelleher');
    expect(screen.getAllByText('Came on')).toHaveLength(2);
    expect(screen.getAllByText(/^Unused: /).length).toBeGreaterThan(0);
  });

  it('lists the eleven when the formation is one we cannot place', async () => {
    const page = await gamePage<SoccerPage>('soccer-summary-red', 'eng.1');
    page.lineups.home!.rows = null;
    await showGame(page);
    expect(screen.queryByRole('list', { name: /Brentford line-up/ })).toBeNull();
    expect(screen.getAllByText('Caoimhín Kelleher').length).toBeGreaterThan(0);
  });

  it('goes through a shootout kick by kick', async () => {
    await showGame(await gamePage<SoccerPage>('soccer-summary-pens', 'uefa.champions'));
    const kicks = within(screen.getByRole('heading', { name: /^Shootout/ }).closest('section')!).getAllByRole('listitem');
    expect(kicks).toHaveLength(10);
    expect(text(kicks[3])).toContain('Eberechi Eze missed');
  });

  it('shows only the score when ESPN has nothing more', async () => {
    const page = await gamePage<SoccerPage>('soccer-summary-red', 'eng.1');
    await showGame({ ...page, timeline: [], lineups: { away: null, home: null }, teamStats: [], shootout: [], commentary: [] });
    expect(screen.queryAllByRole('heading', { level: 2 })).toHaveLength(0);
  });
});
