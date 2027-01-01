// FIX-board-010: the board lens carries a fourth BGG view in its switcher,
// rendering the BoardGameGeek hot list from the live board.live_hot macro.
// Success lists ranked games with a LIVE badge; an unreachable upstream
// shows an honest message with Retry — no LIVE badge, no game rows.
// Pristine has exactly Wall/Timeline/Table and no BGG tab.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a), api: { post: vi.fn(), get: vi.fn() } }));
vi.mock('@/components/lens/LensShell', () => ({ LensShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/components/board/BoardKeepMenu', () => ({ BoardKeepMenu: () => <div data-testid="keep" /> }));
vi.mock('@/lib/realtime/socket', () => ({ subscribe: () => () => {} }));

import { BggPanel } from '@/components/board/wall/BggPanel';
import CorkWall from '@/components/board/wall/CorkWall';

const ok = (result: unknown) => Promise.resolve({ data: { ok: true, result } });
const calls = (a: string) => lensRun.mock.calls.filter((c) => c[1] === a).map((c) => c[2]);
const GAMES = [
  { id: '1', rank: 1, name: 'Brass: Birmingham', yearPublished: '2018', thumbnail: 'https://x/1.jpg' },
  { id: '2', rank: 2, name: 'Gloomhaven', yearPublished: '2017', thumbnail: 'https://x/2.jpg' },
];
function boardServer() {
  lensRun.mockImplementation((_d: string, a: string) => {
    if (a === 'board-list') return ok({ boards: [{ id: 'b1', name: 'Launch', columnCount: 1, cardCount: 0, createdAt: '', role: 'owner', owner: { id: 'u-ada', name: 'ada' }, shared: true }] });
    if (a === 'board-detail') return ok({ board: { id: 'b1', name: 'Launch', ownerId: 'u-ada', createdAt: '', columns: [{ id: 'c1', name: 'To Do' }], cards: [], labelDefs: [] }, role: 'owner', members: [{ userId: 'u-ada', name: 'ada', role: 'owner' }], me: 'u-ada' });
    if (a === 'board-presence') return ok({ here: [] });
    return ok({});
  });
}
beforeEach(() => { lensRun.mockReset(); });

describe('BggPanel', () => {
  it('success lists the ranked games with a LIVE badge', async () => {
    lensRun.mockImplementation((_d: string, a: string) => (a === 'live_hot' ? ok({ ok: true, games: GAMES }) : ok({})));
    render(<BggPanel />);
    expect(await screen.findAllByTestId('cw-bgg-game')).toHaveLength(2);
    expect(screen.getByText('Live')).toBeTruthy();
    const rows = screen.getAllByTestId('cw-bgg-game');
    expect(rows[0]).toHaveTextContent('Brass: Birmingham');
    expect(rows[0]).toHaveTextContent('(2018)');
    expect(rows[1]).toHaveTextContent('Gloomhaven');
    expect(calls('live_hot')).toHaveLength(1);
  });
  it('an unreachable upstream shows an honest message with Retry — no LIVE badge, no rows', async () => {
    lensRun.mockImplementation((_d: string, a: string) => (a === 'live_hot' ? ok({ ok: false, reason: 'upstream_unavailable', error: 'boardgamegeek.com returned no items' }) : ok({})));
    render(<BggPanel />);
    expect(await screen.findByRole('alert')).toHaveTextContent('BoardGameGeek is unreachable right now.');
    expect(screen.queryByText('Live')).toBeNull();
    expect(screen.queryByTestId('cw-bgg-game')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(calls('live_hot')).toHaveLength(2));
  });
  it('a refused lens call shows the same honest state', async () => {
    lensRun.mockImplementation((_d: string, a: string) => (a === 'live_hot' ? Promise.resolve({ data: { ok: false, error: 'not available' } }) : ok({})));
    render(<BggPanel />);
    expect(await screen.findByRole('alert')).toHaveTextContent('BoardGameGeek is unreachable right now.');
    expect(screen.queryByText('Live')).toBeNull();
  });
});

describe('the views switcher', () => {
  it('carries Wall, Timeline, Table and BGG; BGG opens the hot list', async () => {
    boardServer();
    lensRun.mockImplementation((_d: string, a: string) => {
      if (a === 'live_hot') return ok({ ok: true, games: GAMES });
      if (a === 'board-list') return ok({ boards: [{ id: 'b1', name: 'Launch', columnCount: 1, cardCount: 0, createdAt: '', role: 'owner', owner: { id: 'u-ada', name: 'ada' }, shared: true }] });
      if (a === 'board-detail') return ok({ board: { id: 'b1', name: 'Launch', ownerId: 'u-ada', createdAt: '', columns: [{ id: 'c1', name: 'To Do' }], cards: [], labelDefs: [] }, role: 'owner', members: [{ userId: 'u-ada', name: 'ada', role: 'owner' }], me: 'u-ada' });
      if (a === 'board-presence') return ok({ here: [] });
      return ok({});
    });
    render(<CorkWall />);
    await screen.findByTestId('cork-wall');
    await screen.findByRole('tab', { name: /Board games/ });
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['Wall 1', 'Timeline 2', 'Table 3', 'Board games 4']);
    fireEvent.click(screen.getByRole('tab', { name: /Board games/ }));
    expect(await screen.findByTestId('cw-bgg')).toBeTruthy();
    expect(await screen.findAllByTestId('cw-bgg-game')).toHaveLength(2);
  });
});
