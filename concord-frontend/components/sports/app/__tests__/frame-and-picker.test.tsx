import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  call: vi.fn(), push: vi.fn(), commands: [] as { id: string; keys: string; action: () => void }[],
  path: '/lenses/sports', query: new URLSearchParams(),
}));
vi.mock('@/lib/lens-kit/api', () => ({ lensCall: h.call }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ isAuthenticated: true, isLoading: false }) }));
vi.mock('@/lib/guest-bridge', () => ({ openGuestAuth: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: h.push }), useParams: () => ({}), useSearchParams: () => h.query, usePathname: () => h.path,
}));
vi.mock('@/components/lens/LensShell', () => ({ LensShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: vi.fn() }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: (c: typeof h.commands) => { h.commands = c; } }));
vi.mock('@/hooks/useRealtimeLens', () => ({ useRealtimeLens: () => ({ latestData: { score: 3 }, isLive: true, lastUpdated: null, insights: [] }) }));
const stub = vi.hoisted(() => (name: string) => ({ [name]: (p: Record<string, unknown>) => <div data-testid={name} data-props={JSON.stringify(p)} /> }));
vi.mock('@/components/lens/DTUExportButton', () => stub('DTUExportButton'));
vi.mock('@/components/lens/LensFeedButton', () => stub('LensFeedButton'));
vi.mock('@/components/lens/LiveIndicator', () => stub('LiveIndicator'));
vi.mock('@/components/lens/RealtimeDataPanel', () => stub('RealtimeDataPanel'));
vi.mock('@/components/lens/SessionRail', () => stub('SessionRail'));
vi.mock('@/components/feeds/LensFeedPanel', () => stub('LensFeedPanel'));
vi.mock('@/components/sports/LiveScoreboard', () => stub('LiveScoreboard'));
vi.mock('@/components/sports/SportsFanSection', () => stub('SportsFanSection'));
vi.mock('@/components/sports/SportsMatchesPanel', () => stub('SportsMatchesPanel'));
vi.mock('@/components/sports/SportsStatsPanel', () => stub('SportsStatsPanel'));
vi.mock('@/components/sports/SportsTrainingPanel', () => stub('SportsTrainingPanel'));
vi.mock('@/components/sports/SportsSpectatorHub', () => stub('SportsSpectatorHub'));
vi.mock('@/components/sports/SportsLeaguesPanel', () => stub('SportsLeaguesPanel'));
vi.mock('@/components/sports/SportsActivityView', () => stub('SportsActivityView'));

import { FeedsTool } from '../home/FeedsTool';
import { FollowPicker, MatchOldFollow } from '../home/FollowPicker';
import { MoreView } from '../home/MoreView';
import { FollowsProvider } from '../shared/follows';
import { SPORTS } from '../sports/registry';
import { FieldLines } from '../shell/FieldLines';
import { SportsFrame } from '../shell/SportsFrame';
import { Atmosphere } from '../team/Atmosphere';
import { useWorld } from '../team/WorldContext';
import { worldFor, type World } from '../team/world';

type Reply = { ok: boolean; result?: unknown; error?: string };
let replies: Record<string, (input: Record<string, unknown>) => Reply>;
const calls = (name: string) => h.call.mock.calls.filter((c) => c[1] === name).map((c) => c[2]);
const KNICKS = { id: '18', name: 'New York Knicks', abbrev: 'NY', place: 'New York', logo: null, color: '006bb6', alt: 'f58426', sport: 'basketball', league: 'nba', leagueName: 'NBA' };
const knicksWorld = (): World => ({ ...worldFor({ id: '18', sport: 'basketball', league: 'nba', name: 'New York Knicks', nick: 'Knicks', color: '006bb6', alt: 'f58426' }), crest: { logo: null, abbrev: 'NY', color: '006bb6' } });

beforeEach(() => {
  h.push.mockReset(); h.path = '/lenses/sports'; h.query = new URLSearchParams();
  replies = { 'team-list': () => ({ ok: true, result: { teams: [] } }), 'team-follow': () => ({ ok: true }) };
  h.call.mockReset();
  h.call.mockImplementation(async (_d: string, name: string, input = {}) => replies[name]?.(input) ?? { ok: false, error: `no reply set for ${name}` });
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('picking teams to follow', () => {
  const show = (ui: React.ReactElement) => render(<FollowsProvider>{ui}</FollowsProvider>);

  it('searches every league by name, says which league each team is in, and follows the real team', async () => {
    replies['espn-teams'] = () => ({ ok: true, result: { teams: [KNICKS], failed: ['MLS'] } });
    show(<FollowPicker />);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search teams and players' }), { target: { value: 'Knicks' } });
    const row = (await screen.findByText('New York Knicks')).closest('li')!;
    expect(row).toHaveTextContent('NBA');
    expect(calls('espn-teams').at(-1)).toEqual({ q: 'knicks' });
    expect(screen.getByRole('status')).toHaveTextContent('Couldn’t search MLS.');
    fireEvent.click(within(row).getByRole('button', { name: 'Follow New York Knicks' }));
    await waitFor(() => expect(calls('team-follow')).toEqual([{ league: 'nba', teamId: '18', following: true, replaces: undefined }]));
  });

  it('lists one league when it is picked, and offers another try when that fails', async () => {
    replies['espn-teams'] = () => ({ ok: false, error: 'ESPN isn’t answering.' });
    show(<FollowPicker />);
    const nba = within(screen.getByRole('group', { name: 'Leagues' })).getByRole('button', { name: 'NBA' });
    fireEvent.click(nba);
    expect(await screen.findByText(/ESPN isn’t answering/)).toBeInTheDocument();
    expect(nba).toHaveAttribute('aria-pressed', 'true');
    expect(calls('espn-teams')).toEqual([{ league: 'nba', q: '' }]);
    replies['espn-teams'] = () => ({ ok: true, result: { teams: [], failed: [] } });
    fireEvent.click(screen.getByRole('button', { name: /try again|retry/i }));
    expect(await screen.findByText(/No one called/)).toBeInTheDocument();
  });

  it('swaps an old typed-in follow for the real team, or removes it', async () => {
    replies['espn-teams'] = () => ({ ok: true, result: { teams: [KNICKS], failed: [] } });
    show(<MatchOldFollow follow={{ id: 'old1', name: 'Knicks', league: 'NBA' }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Match this team' }));
    expect(screen.getByRole('searchbox')).toHaveValue('Knicks');
    fireEvent.click(await screen.findByRole('button', { name: 'Follow New York Knicks' }));
    await waitFor(() => expect(calls('team-follow').at(-1)).toMatchObject({ teamId: '18', following: true, replaces: 'old1' }));
    replies['team-follow'] = () => ({ ok: false, error: 'Not saved.' });
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(await screen.findByText('Not saved.')).toBeInTheDocument();
    expect(calls('team-follow').at(-1)).toEqual({ name: 'Knicks', league: 'NBA' });
  });
});

describe('the older tools', () => {
  it('links to all eight and opens the first', async () => {
    render(<MoreView />);
    const links = within(screen.getByRole('navigation', { name: 'More tools' })).getAllByRole('link');
    expect(links.map((l) => l.textContent)).toEqual(['Fan hub', 'Matches', 'Record', 'Training', 'Spectator', 'League simulator', 'Workbench', 'Feeds and saving']);
    expect(links[5]).toHaveAttribute('href', '/lenses/sports?view=more&tool=leagues');
    expect(screen.getByRole('heading', { level: 1, name: 'Fan hub' })).toBeInTheDocument();
  });

  it('opens the tool in the address, and says the simulator isn’t real games', () => {
    h.query = new URLSearchParams('view=more&tool=leagues');
    render(<MoreView />);
    expect(screen.getByRole('heading', { level: 1, name: 'League simulator' })).toBeInTheDocument();
    expect(screen.getByText(/not real games/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'League simulator' })).toHaveAttribute('aria-current', 'page');
  });

  it('loads the panel each address asks for', async () => {
    const PANELS = { fan: 'SportsFanSection', matches: 'SportsMatchesPanel', record: 'SportsStatsPanel', training: 'SportsTrainingPanel', spectator: 'SportsSpectatorHub', leagues: 'SportsLeaguesPanel', workbench: 'SportsActivityView', feeds: 'LiveScoreboard' };
    for (const [tool, panel] of Object.entries(PANELS)) {
      h.query = new URLSearchParams(`view=more&tool=${tool}`);
      const v = render(<MoreView />);
      expect(await screen.findByTestId(panel)).toBeInTheDocument();
      v.unmount();
    }
  });

  it('the feeds tool saves and shows the live data it was given', () => {
    render(<FeedsTool />);
    const props = (id: string) => JSON.parse(screen.getByTestId(id).dataset.props!);
    expect(props('DTUExportButton')).toMatchObject({ domain: 'sports', data: { score: 3 } });
    expect(props('RealtimeDataPanel')).toMatchObject({ domain: 'sports', data: { score: 3 }, isLive: true });
    expect(props('LensFeedPanel')).toEqual({ lensId: 'sports' });
    expect(screen.getByTestId('LiveScoreboard')).toBeInTheDocument();
  });
});

describe('each sport’s own pages', () => {
  it('opens a board for every sport, and a game page for the ones that have one', async () => {
    replies['sport-board'] = replies['sport-event'] = () => ({ ok: false, error: 'ESPN isn’t answering.' });
    for (const sport of SPORTS) {
      const league = sport.leagues[0].id;
      for (const page of [<sport.Board key="b" sport={sport} league={league} date={null} />, sport.Game && <sport.Game key="g" sport={sport} league={league} eventId="1" />]) {
        if (!page) continue;
        const v = render(<FollowsProvider>{page}</FollowsProvider>);
        expect(await screen.findByText(/ESPN isn’t answering/)).toBeInTheDocument();
        v.unmount();
      }
    }
    expect(SPORTS.filter((s) => s.Game).map((s) => s.id)).toEqual(['football', 'basketball', 'baseball', 'hockey', 'soccer', 'tennis', 'golf']);
    expect(new Set(calls('sport-board').map((c) => c.league)).size).toBe(7);
  });
});

describe('the frame around every sports page', () => {
  it('draws each sport’s own markings, and the running track for anything else', () => {
    const drawn = (sport: string) => { const v = render(<FieldLines sport={sport} />); const html = v.container.querySelector('svg')!.innerHTML; v.unmount(); return html; };
    const sports = ['home', 'football', 'basketball', 'baseball', 'hockey', 'soccer', 'tennis', 'golf'].map(drawn);
    expect(new Set(sports).size).toBe(8);
    expect(drawn('curling')).toBe(sports[0]);
  });

  it('marks the sport you are in and gives every sport a number key', async () => {
    h.path = '/lenses/sports/hockey';
    render(<SportsFrame><p>the page</p></SportsFrame>);
    expect(screen.getByText('the page').closest('.scoreboard')).toHaveAttribute('data-sport', 'hockey');
    expect(screen.getByRole('link', { name: 'Hockey' })).toHaveAttribute('aria-current', 'page');
    expect(h.commands.map((c) => c.keys)).toEqual(['0', '1', '2', '3', '4', '5', '6', '7']);
    h.commands.forEach((c) => c.action());
    expect(h.push.mock.calls.map((c) => c[0])).toEqual(['', '/football', '/basketball', '/baseball', '/hockey', '/soccer', '/tennis', '/golf'].map((s) => `/lenses/sports${s}`));
    await act(async () => {});
  });

  it('takes a team’s look while its page is open and hands it back after', async () => {
    vi.useFakeTimers();
    const world = { ...knicksWorld(), photo: 'https://a.espncdn.com/ground.jpg' };
    const Team = () => { useWorld(world); return <p>team</p>; };
    const v = render(<SportsFrame><Team /></SportsFrame>);
    const frame = v.container.querySelector('.scoreboard')!;
    expect(frame).toHaveAttribute('data-world', world.id);
    expect(frame).toHaveAttribute('data-arriving');
    expect(v.container.querySelector('.tw-photo')).toHaveAttribute('src', world.photo);
    expect(v.container.querySelector('.sb-field')).toBeNull();
    await act(async () => { vi.advanceTimersByTime(1800); });
    expect(frame).not.toHaveAttribute('data-arriving');
    v.rerender(<SportsFrame><p>board</p></SportsFrame>);
    await act(async () => { vi.advanceTimersByTime(10); });
    expect(frame).not.toHaveAttribute('data-world');
    expect(v.container.querySelector('.sb-field')).not.toBeNull();
  });
});

describe('the moving backdrop', () => {
  let frames: FrameRequestCallback[], gl: Record<string, ReturnType<typeof vi.fn>>, seen: (on: boolean) => void, linked: boolean, lose: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    frames = []; linked = true; lose = vi.fn();
    const named = ['createProgram', 'createShader', 'createBuffer', 'shaderSource', 'compileShader', 'attachShader', 'linkProgram', 'useProgram', 'bindBuffer', 'bufferData', 'enableVertexAttribArray', 'bindAttribLocation', 'vertexAttribPointer', 'getAttribLocation', 'uniform1f', 'uniform2f', 'uniform3f', 'drawArrays', 'viewport', 'getShaderInfoLog'];
    gl = Object.fromEntries(named.map((n) => [n, vi.fn(() => ({}))]));
    gl.getShaderParameter = vi.fn(() => true); gl.getProgramParameter = vi.fn(() => linked);
    gl.getUniformLocation = vi.fn((_p, n) => n); gl.getExtension = vi.fn(() => ({ loseContext: lose }));
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => gl) as never);
    vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => frames.push(f));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    // The test setup defines this one so it can only be assigned, not redefined.
    window.IntersectionObserver = class {
      constructor(cb: (e: { isIntersecting: boolean }[]) => void) { seen = (on) => cb([{ isIntersecting: on }]); }
      observe() {} disconnect() {}
    } as never;
  });
  const realObserver = window.IntersectionObserver;
  afterEach(() => { window.IntersectionObserver = realObserver; });
  const still = (on: boolean) => vi.stubGlobal('matchMedia', () => ({ matches: on }));

  it('draws in the team’s colours, follows the pointer, stops off screen and lets go of the graphics card', () => {
    still(false);
    const v = render(<div className="sb-page"><Atmosphere world={knicksWorld()} /></div>);
    expect(gl.uniform3f).toHaveBeenCalledWith('A', ...knicksWorld().light.a.map((c) => c / 255));
    expect(gl.drawArrays).toHaveBeenCalledTimes(1);
    act(() => frames.shift()!(100));
    expect(gl.drawArrays).toHaveBeenCalledTimes(2);
    vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 100, height: 100 } as DOMRect);
    const stage = v.container.querySelector<HTMLElement>('.sb-page')!;
    fireEvent(stage, Object.assign(new Event('pointermove'), { clientX: 100, clientY: 0 }));
    expect(stage.style.getPropertyValue('--mx')).toBe('1');
    seen(false); frames.shift()!(200);
    expect(frames).toHaveLength(0);
    seen(true);
    expect(frames).toHaveLength(1);
    v.rerender(<div className="sb-page" />);
    expect(lose).toHaveBeenCalledOnce();
    expect(stage.style.getPropertyValue('--mx')).toBe('');
  });

  it('holds still for reduced motion', () => {
    still(true);
    render(<div className="sb-page"><Atmosphere world={knicksWorld()} /></div>);
    expect(gl.drawArrays).toHaveBeenCalledTimes(1);
    expect(frames).toHaveLength(0);
  });

  it('leaves the plain wall when the backdrop can’t be drawn', () => {
    still(false); linked = false;
    const v = render(<Atmosphere world={knicksWorld()} />);
    expect(v.container.querySelector('canvas')).toBeNull();
    expect(gl.drawArrays).not.toHaveBeenCalled();
  });
});
