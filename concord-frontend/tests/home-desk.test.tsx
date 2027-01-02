// The signed-in Home: real day, real projects, suggestions that say why, and an order only the person changes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

type Reply = { ok: boolean; result?: unknown; error?: string };
const replies: Record<string, (input: Record<string, unknown>) => Reply> = {};
const lensRun = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ lensRun, api: { get: vi.fn() } }));

import { HomeDesk } from '@/components/hub/HomeDesk';
import { LENS_REGISTRY } from '@/lib/lens-registry';
import { localDay, readVisitDays, recordLensVisit, VISIT_DAYS_KEY } from '@/lib/recent-lenses';
import { buildAppDirectory, resolveApps } from '@/lib/shell/app-directory';
import { homeSections, suggestApps, useDeskSync } from '@/lib/shell/desk';
import { useUIStore } from '@/store/ui';

const today = localDay();
const DAY = {
  today, failed: [], overdue: 1, taskCount: 3, eventCount: 1, projectCount: 1,
  tasks: [
    { app: 'productivity', id: 't1', title: 'Pay rent', due: '2020-01-02', overdue: true },
    { app: 'projects', id: 'p1', title: 'Order lumber', due: today, overdue: false, status: 'in_review', project: 'Deck build', projectId: 'prj 1' },
    { app: 'calendar', id: 'c1', title: 'Call mum', due: today, overdue: false },
  ],
  events: [{ id: 'e1', title: 'Dentist', start: `${today}T15:00:00.000Z`, end: `${today}T15:30:00.000Z`, allDay: false, location: 'Main St' }],
  projects: [{ id: 'prj 1', name: 'Deck build', taskCount: 4, doneCount: 1, progressPct: 25, targetDate: null, next: 'Pour footings' }],
};
const calls = (action: string) => lensRun.mock.calls.filter((c) => c[1] === action).map((c) => c[2]);
const show = () => render(
  <QueryClientProvider client={new QueryClient()}><HomeDesk start={<p>first steps</p>} /></QueryClientProvider>);
const sections = () => screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);

beforeEach(() => {
  localStorage.clear();
  lensRun.mockReset();
  for (const key of Object.keys(replies)) delete replies[key];
  replies.today = () => ({ ok: true, result: DAY });
  replies.motion = () => ({ ok: true, result: { threads: [], count: 0 } });
  // lensRun takes either (app, action, input) or one object.
  lensRun.mockImplementation(async (app: string | { action: string; input: Record<string, unknown> }, name: string, sent: Record<string, unknown>) => {
    const [action, input] = typeof app === 'string' ? [name, sent] : [app.action, app.input];
    return { data: replies[action]?.(input) ?? { ok: true, result: {} } };
  });
  useUIStore.setState({ homeOrder: [], homeHidden: [], mutedApps: [], pinnedApps: ['conkay'], toasts: [], userRole: 'user' });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('Home', () => {
  it('shows the day and the projects, each leading to the app it lives in', async () => {
    show();
    expect(await screen.findByText('Dentist')).toBeInTheDocument();
    expect(screen.getByText('1 late')).toBeInTheDocument();
    expect(screen.getByText('Due Jan 2')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Deck build: 25% done' })).toBeInTheDocument();
    expect(screen.getByText('1 of 4 done').closest('a')).toHaveAttribute('href', '/lenses/projects?project=prj%201');
    expect(screen.getByText('Next: Pour footings')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Deck build' })).toHaveAttribute('href', '/lenses/projects?project=prj%201');
    // Nothing used yet: no made-up suggestions, no empty boxes.
    expect(sections()).toEqual(['Today', 'Projects', 'Where to start']);
  });

  it('shows work that is still going, and leaves the section out when there is none', async () => {
    replies.motion = () => ({ ok: true, result: { count: 1, threads: [{ ref: 'trades.job:1', title: 'Water heater', who: 'Lee', says: 'Not booked', next: 'Put it on your calendar', disagrees: false, apps: [{ ref: 'a', app: 'trades', name: 'Job' }] }] } });
    show();
    expect(await screen.findByRole('button', { name: /Water heater/ })).toHaveTextContent('Lee · Next: put it on your calendar');
    expect(sections()).toEqual(['Today', 'Work in motion', 'Projects', 'Where to start']);
  });

  it('finishes a task in its own app and can put it back as it was', async () => {
    show();
    const box = (name: string) => screen.getByRole('checkbox', { name });
    await screen.findByText('Pay rent');
    for (const name of ['Pay rent', 'Order lumber', 'Call mum']) await act(async () => { fireEvent.click(box(name)); });
    expect(calls('task-complete')).toEqual([{ id: 't1' }]);
    expect(calls('task-move-status')).toEqual([{ id: 'p1', status: 'done' }]);
    expect(calls('tasks-toggle')).toEqual([{ id: 'c1' }]);
    expect(box('Order lumber')).toBeChecked();
    await act(async () => { fireEvent.click(box('Order lumber')); });
    expect(calls('task-move-status')[1]).toEqual({ id: 'p1', status: 'in_review' });
    expect(box('Order lumber')).not.toBeChecked();
  });

  it('unticks the box and says why when the app refuses', async () => {
    replies['task-move-status'] = () => ({ ok: false, error: 'Blocked by “Pour footings”' });
    show();
    await screen.findByText('Order lumber');
    await act(async () => { fireEvent.click(screen.getByRole('checkbox', { name: 'Order lumber' })); });
    expect(screen.getByRole('checkbox', { name: 'Order lumber' })).not.toBeChecked();
    expect(useUIStore.getState().toasts[0].message).toBe('Blocked by “Pour footings”');
  });

  it('adds a task for today and reads the day again', async () => {
    show();
    const input = await screen.findByLabelText('Add a task for today');
    fireEvent.change(input, { target: { value: '  Buy milk ' } });
    fireEvent.click(screen.getByText('Add'));
    await waitFor(() => expect(calls('today')).toHaveLength(2));
    expect(calls('task-add')).toEqual([{ content: 'Buy milk', dueDate: today }]);
    expect(input).toHaveValue('');
  });

  it('never calls a day it could not read empty', async () => {
    replies.today = () => ({ ok: true, result: { ...DAY, tasks: [], taskCount: 0, events: [], failed: ['calendar'] } });
    show();
    expect(await screen.findByText(/Calendar didn’t answer/)).toBeInTheDocument();
    expect(screen.queryByText('Nothing due today.')).toBeNull();
    cleanup();
    replies.today = () => ({ ok: false, error: 'down' });
    show();
    expect(await screen.findByText(/Your day didn’t load/, {}, { timeout: 4000 })).toBeInTheDocument();
  });

  it('moves, hides and brings back sections only when asked', async () => {
    show();
    await screen.findByText('Dentist');
    expect(screen.queryByLabelText('Hide Today')).toBeNull();
    fireEvent.click(screen.getByText('Arrange Home'));
    // Every section is out while arranging, the empty ones too, so a move is always one you can see.
    expect(sections().slice(0, 3)).toEqual(['Today', 'Work in motion', 'Projects']);
    expect(screen.getByText('Work that moves from one app to another will show here.')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Move Today down'));
    fireEvent.click(screen.getByLabelText('Move Today down'));
    expect(sections().slice(0, 3)).toEqual(['Work in motion', 'Projects', 'Today']);
    fireEvent.click(screen.getByLabelText('Hide Projects'));
    expect(sections()).not.toContain('Projects');
    fireEvent.click(within(screen.getByRole('group', { name: 'Hidden sections' })).getByText('Projects'));
    fireEvent.click(screen.getByText('Done'));
    expect(sections()).toEqual(['Projects', 'Today', 'Where to start']);
    fireEvent.click(screen.getByText('Arrange Home'));
    fireEvent.click(screen.getByText('Put it back how it was'));
    expect(useUIStore.getState()).toMatchObject({ homeOrder: [], homeHidden: [] });
  });

  it('suggests an app from what was really opened; it can be pinned or sent away', async () => {
    const back = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return localDay(d); };
    localStorage.setItem(VISIT_DAYS_KEY, JSON.stringify({ welding: [back(1), back(3)], plumbing: [back(2), back(3)] }));
    show();
    await screen.findByText('Dentist');
    // Two older pages of one app are one app: three different days.
    expect(screen.getByText('Opened on 3 of the last 7 days').closest('a')).toHaveAttribute('href', '/lenses/trades');
    fireEvent.click(screen.getByLabelText('Stop suggesting Trades'));
    expect(useUIStore.getState().mutedApps).toEqual(['trades']);
    expect(sections()).not.toContain('For you');
    act(() => useUIStore.setState({ mutedApps: [] }));
    fireEvent.click(screen.getByLabelText('Pin Trades'));
    expect(useUIStore.getState().pinnedApps).toContain('trades');
    expect(sections()).not.toContain('For you');
  });
});

describe('what Home works from', () => {
  const apps = buildAppDirectory(LENS_REGISTRY);
  it('puts a section added later at the end and ignores unknown ones', () => {
    expect(homeSections(['recent', 'gone', 'today', 'recent'])).toEqual(['recent', 'today', 'threads', 'projects', 'suggested', 'start']);
  });

  it('gives the reason for a neighbour, and nothing at all without facts', () => {
    const none = { apps, pinned: [], muted: [], recent: [], days: {}, today };
    expect(suggestApps(none)).toEqual([]);
    const recent = resolveApps(['trades'], apps);
    const [next] = suggestApps({ ...none, recent });
    expect(next.app.shelf!.category).toBe(recent[0].shelf!.category);
    expect(next.why).toMatch(/^In .+, next to Trades$/);
    expect(suggestApps({ ...none, recent, muted: [next.app.id] })[0].app.id).not.toBe(next.app.id);
  });

  it('counts a day once and forgets days older than two weeks', () => {
    localStorage.setItem(VISIT_DAYS_KEY, JSON.stringify({ art: ['2020-01-01'], music: 'broken' }));
    recordLensVisit('trades');
    recordLensVisit('music');
    recordLensVisit('trades');
    expect(readVisitDays()).toEqual({ trades: [today], music: [today] });
  });
});

describe('the desk follows the account', () => {
  const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  beforeEach(() => vi.useFakeTimers());

  it('loads what was saved without saving it straight back', async () => {
    replies['desk-get'] = () => ({ ok: true, result: { desk: { pins: ['music'], hidden: ['recent'] } } });
    renderHook(() => useDeskSync(true));
    await settle();
    expect(useUIStore.getState()).toMatchObject({ pinnedApps: ['music'], homeHidden: ['recent'] });
    expect(calls('desk-save')).toEqual([]);
  });

  it('saves only what changed, once', async () => {
    renderHook(() => useDeskSync(true));
    await settle();
    act(() => { useUIStore.getState().toggleAppPin('art'); useUIStore.getState().toggleAppPin('food'); });
    await settle();
    expect(calls('desk-save')).toEqual([{ pins: ['conkay', 'art', 'food'] }]);
  });

  it('keeps a new pin if the initial account response arrives after a save', async () => {
    const load = Promise.withResolvers<{ data: Reply }>();
    lensRun.mockReturnValueOnce(load.promise);
    renderHook(() => useDeskSync(true));
    act(() => useUIStore.getState().toggleAppPin('calendar'));
    await settle();
    load.resolve({ data: { ok: true, result: { desk: { pins: ['music'], hidden: ['recent'] } } } });
    await settle();
    expect(useUIStore.getState()).toMatchObject({ pinnedApps: ['conkay', 'calendar'], homeHidden: ['recent'] });
  });

  it('serializes a pin and its undo, then retries a failed write on reconnect', async () => {
    renderHook(() => useDeskSync(true));
    await settle();
    const first = Promise.withResolvers<{ data: Reply }>();
    lensRun.mockReturnValueOnce(first.promise);
    act(() => useUIStore.getState().toggleAppPin('calendar'));
    await settle();
    act(() => useUIStore.getState().toggleAppPin('calendar'));
    await settle();
    expect(calls('desk-save')).toEqual([{ pins: ['conkay', 'calendar'] }]);
    replies['desk-save'] = () => ({ ok: false });
    first.resolve({ data: { ok: true } });
    await settle();
    expect(calls('desk-save').at(-1)).toEqual({ pins: ['conkay'] });
    delete replies['desk-save'];
    window.dispatchEvent(new Event('online'));
    await settle();
    expect(calls('desk-save')).toHaveLength(3);
    expect(localStorage.getItem('concord:desk-unsaved')).toBe('[]');
  });

  it('a change that never reached the account is sent next time, not overwritten', async () => {
    replies['desk-save'] = () => ({ ok: false });
    replies['desk-get'] = () => ({ ok: true, result: { desk: { pins: ['music'], order: ['recent'] } } });
    const first = renderHook(() => useDeskSync(true));
    await settle();
    act(() => useUIStore.getState().toggleAppPin('art'));
    await settle();
    expect(useUIStore.getState().toasts.at(-1)!.message).toMatch(/not saved to your account/);
    first.unmount();
    delete replies['desk-save'];
    renderHook(() => useDeskSync(true));
    await settle();
    expect(useUIStore.getState()).toMatchObject({ pinnedApps: ['music', 'art'], homeOrder: ['recent'] });
    expect(calls('desk-save').at(-1)).toEqual({ pins: ['music', 'art'] });
  });

  it('does nothing for a visitor, and forgets what the last account left unsent', async () => {
    localStorage.setItem('concord:desk-unsaved', '["pins"]');
    renderHook(() => useDeskSync(false));
    await settle();
    expect(lensRun).not.toHaveBeenCalled();
    expect(localStorage.getItem('concord:desk-unsaved')).toBe('[]');
  });
});
