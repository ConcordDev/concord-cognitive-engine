// What the live news wire and the message side panels put on screen, and what their buttons really do.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';

const { lensRun } = vi.hoisted(() => ({ lensRun: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ lensRun }));

import LiveFeed, { adaptToLiveFeedArticles } from '@/components/lens/LiveFeed';
import { ActivityFeed, InboxOverview, ScheduledList, SnoozedList } from '@/components/message/SidePanels';

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const answers = (by: Record<string, unknown>) => lensRun.mockImplementation(async ({ action }) => ({ data: { ok: true, result: by[action] } }));
const asked = (action: string) => lensRun.mock.calls.filter(([c]) => c.action === action).map(([c]) => c.input);

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); lensRun.mockReset(); });

describe('the live wire', () => {
  const story = (title: string, ms: number, more = {}) => ({ source: 'Wire', title, link: `https://news.example/${title}`, pubDate: ago(ms), ...more });

  it('shows nothing until there is news', () => {
    for (const articles of [null, undefined, []]) { const { container, unmount } = render(<LiveFeed domain="legal" articles={articles} />); expect(container.firstChild).toBeNull(); unmount(); }
  });
  it('leads with the first story, links to the originals, and says how old each one is', () => {
    render(<LiveFeed domain="legal" isLive lastUpdated={ago(5 * MIN)} articles={[story('first', 10_000, { summary: 'What happened', imageUrl: 'https://news.example/a.jpg' }), story('second', 3 * HOUR), story('third', 2 * DAY)]} />);
    expect(screen.getByText('Court Wire')).toBeTruthy(); expect(screen.getByText('live')).toBeTruthy(); expect(screen.getByText('5m ago')).toBeTruthy();
    const top = screen.getByText(/Top story/).closest('article') as HTMLElement;
    expect(within(top).getByRole('link').getAttribute('href')).toBe('https://news.example/first');
    expect(within(top).getByText('What happened')).toBeTruthy(); expect(within(top).getByText('just now')).toBeTruthy(); expect(top.querySelector('img')).toBeTruthy();
    expect(screen.getByText(/3h ago/)).toBeTruthy(); expect(screen.getByText(/2d ago/)).toBeTruthy();
  });
  it('shows no offline badge beside stories, and keeps to the limit', () => {
    render(<LiveFeed domain="something-new" heroFirst={false} limit={2} articles={[story('a', DAY), story('b', DAY), story('c', DAY)]} />);
    expect(screen.queryByText('offline')).toBeNull(); expect(screen.getByText('Live Wire')).toBeTruthy(); expect(screen.queryByText(/Top story/)).toBeNull();
    expect(screen.getAllByRole('article')).toHaveLength(2); expect(screen.queryByText('c')).toBeNull();
  });
  it('a story with no link is plain words, and a date it cannot read is shown as it came', () => {
    render(<LiveFeed domain="news" articles={[{ source: 'A', title: 'top' }, { source: 'B', title: 'below', pubDate: 'last Tuesday' }, { source: 'C', title: 'old', pubDate: '2020-02-03T12:00:00.000Z' }]} />);
    expect(screen.queryByRole('link')).toBeNull(); expect(screen.getByText('B · last Tuesday')).toBeTruthy(); expect(screen.getByText(/2020/)).toBeTruthy();
  });
  it('takes papers and health alerts as they come, and makes nothing up', () => {
    expect(adaptToLiveFeedArticles({ papers: [{ title: 'P', id: 'https://arxiv.org/abs/1', published: '2026-01-01', category: 'cs.AI' }, { title: 'Q' }] })).toMatchObject([{ source: 'cs.AI', title: 'P', link: 'https://arxiv.org/abs/1' }, { source: 'arXiv', title: 'Q' }]);
    expect(adaptToLiveFeedArticles({ alerts: [{ title: 'Outbreak', link: 'https://who.int/1' }] })).toMatchObject([{ source: 'WHO', title: 'Outbreak' }]);
    const own = [{ source: 'S', title: 'T' }]; expect(adaptToLiveFeedArticles({ articles: own })).toBe(own);
    expect(adaptToLiveFeedArticles(null)).toEqual([]); expect(adaptToLiveFeedArticles({ other: 1 })).toEqual([]);
  });
});

describe('the message side panels', () => {
  it('lists mentions, or says there are none', async () => {
    answers({ 'activity-feed': { mentions: [{ messageId: 'm1', channelId: 'c', senderId: 'u', body: 'Can you look?', ts: ago(HOUR) }] } });
    const { unmount } = render(<ActivityFeed />); expect(await screen.findByText('Can you look?')).toBeTruthy(); expect(screen.getByText('1 mention(s)')).toBeTruthy(); unmount();
    answers({}); render(<ActivityFeed />); expect(await screen.findByText('No mentions yet.')).toBeTruthy();
  });
  it('cancels a scheduled send only after a yes', async () => {
    answers({ 'schedule-list': { scheduled: [{ id: 's1', number: 'S-1', channelId: 'c', body: 'Later', sendAt: '2031-01-01T00:00:00.000Z' }] } });
    const changed = vi.fn(), yes = vi.spyOn(window, 'confirm').mockReturnValue(false); render(<ScheduledList onChanged={changed} />);
    const button = await screen.findByRole('button', { name: 'Cancel this send' });
    fireEvent.click(button); expect(asked('schedule-cancel')).toEqual([]);
    yes.mockReturnValue(true); fireEvent.click(button);
    await waitFor(() => expect(changed).toHaveBeenCalled()); expect(asked('schedule-cancel')).toEqual([{ id: 's1' }]); expect(asked('schedule-list')).toHaveLength(2);
  });
  it('a send that breaks on the way says it is still here', async () => {
    lensRun.mockImplementation(async ({ action }) => { if (action !== 'schedule-list') throw new Error('offline'); return { data: { result: { scheduled: [{ id: 's1', number: 'S-1', channelId: 'c', body: 'Late one', sendAt: ago(DAY), missed: true }] } } }; });
    render(<ScheduledList />); fireEvent.click(await screen.findByRole('button', { name: 'Send now' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/still here/); expect(screen.getByText('Late one')).toBeTruthy();
  });
  it('brings back a snoozed message, and leaves it listed when the server says no', async () => {
    let ok = false; const snoozed = [{ messageId: 'msg-7', until: '2031-01-01T00:00:00.000Z' }];
    lensRun.mockImplementation(async ({ action }) => ({ data: action === 'unsnooze' ? { ok } : { ok: true, result: { snoozed: ok ? [] : snoozed } } }));
    render(<SnoozedList />); const button = await screen.findByRole('button', { name: 'Unsnooze' });
    fireEvent.click(button); await waitFor(() => expect(asked('unsnooze')).toEqual([{ messageId: 'msg-7' }])); expect(screen.getByText('msg-7')).toBeTruthy(); expect(asked('snooze-list')).toHaveLength(1);
    ok = true; fireEvent.click(button); expect(await screen.findByText(/Nothing snoozed/)).toBeTruthy();
  });
  it('counts the inbox and jumps to it, and says so when there is nothing to count', async () => {
    const counts = { channelCount: 4, totalUnread: 1, channelsWithUnread: 1, mentionCount: 2, scheduledCount: 3, snoozedCount: 5 }, jump = vi.fn();
    answers({ 'inbox-summary': counts }); const { unmount } = render(<InboxOverview onJump={jump} />);
    fireEvent.click(await screen.findByRole('button', { name: /1 unread message/ })); expect(jump).toHaveBeenCalledTimes(1); expect(screen.getByText('5 snoozed')).toBeTruthy(); unmount();
    answers({ 'inbox-summary': { ...counts, totalUnread: 0 } }); const quiet = render(<InboxOverview onJump={jump} />); expect(await screen.findByText('Channels')).toBeTruthy(); expect(screen.queryByRole('button')).toBeNull(); quiet.unmount();
    lensRun.mockRejectedValue(new Error('offline')); render(<InboxOverview onJump={jump} />); expect(await screen.findByText('No data.')).toBeTruthy();
  });
});
