/** Lists fed by the server: earthquakes, community fitness posts, retail's product feed, related tools. */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const h = vi.hoisted(() => ({ run: vi.fn(), reddit: vi.fn(), redditOn: true, children: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ lensRun: h.run, api: { get: vi.fn(), post: vi.fn() } }));
vi.mock('@/components/dtu/SaveAsDtuButton', () => ({ SaveAsDtuButton: ({ title, content }: { title: string; content: string }) => <pre aria-label="save">{title}{'\n'}{content}</pre> }));
vi.mock('@/lib/community/reddit-flag', () => ({ isCommunityRedditEnabled: () => h.redditOn }));
vi.mock('@/lib/community/fetch-reddit-listing', () => ({ fetchRedditListing: h.reddit, REDDIT_LISTING_PATH: '/x' }));
vi.mock('@/lib/lens-registry', () => ({ getSubLensChildren: h.children }));
vi.mock('@/components/lens/SubLensCard', () => ({ SubLensCard: ({ id }: { id: string }) => <div>card {id}</div> }));

import { QuakeFeed } from '@/components/emergency-services/QuakeFeed';
import { FitnessFeed } from '@/components/fitness/FitnessFeed';
import { FeedItemsPanel } from '@/components/retail/FeedItemsPanel';
import { SubLensQuickNav } from '@/components/lens/SubLensQuickNav';

const show = (el: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{el}</QueryClientProvider>);
const ok = (result: unknown) => ({ data: { ok: true, result } });
const tile = (label: string) => screen.getByText(label).nextElementSibling!.textContent;

beforeEach(() => { vi.clearAllMocks(); h.redditOn = true; });
afterEach(() => vi.unstubAllEnvs());

describe('QuakeFeed', () => {
  const quake = (id: string, mag: number, extra = {}) => ({ id, properties: { mag, place: `near ${id}`, time: 1_760_000_000_000, url: `https://usgs.test/${id}`, tsunami: 0, ...extra }, geometry: { coordinates: [-122.5, 37.25, 8.4] } });
  const answer = (features: unknown[], stale = false) => h.run.mockImplementation(async (domain: string) => domain === 'public-lookup' ? ok({ data: { features }, stale, fetchedAt: stale ? 1_760_000_000_000 : null }) : ok({ ingested: 1, skipped: 4, source: 'usgs', dtuIds: ['d'] }));

  it('lists the quakes, sums them up, and links each to USGS', async () => {
    answer([quake('Tonga', 6.7, { tsunami: 1, alert: 'orange', felt: 12 }), quake('Napa', 4.6), quake('Reno', 2.9)]);
    show(<QuakeFeed />);
    expect((await screen.findByText('near Tonga')).closest('a')!.getAttribute('href')).toBe('https://usgs.test/Tonga');
    expect([tile('Events'), tile('Max mag'), tile('M5+'), tile('Tsunamis')]).toEqual(['3', 'M6.7', '1', '1']);
    expect(screen.getByText('orange')).toBeTruthy();
    expect(screen.getByText('felt by 12')).toBeTruthy();
    expect(screen.getByLabelText('save').textContent).toMatch(/M6\.7 · near Tonga[\s\S]*TSUNAMI/);
  });

  it('asks for the other feed when you pick one', async () => {
    answer([]);
    show(<QuakeFeed />);
    expect(await screen.findByText('No events in this feed.')).toBeTruthy();
    expect(tile('Max mag')).toBe('—');
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '2.5_day' } });
    await waitFor(() => expect(h.run).toHaveBeenLastCalledWith('public-lookup', 'usgs-quakes', { feed: '2.5_day' }));
  });

  it('says when the data is old, and when there is none', async () => {
    answer([quake('Napa', 4.6)], true);
    const first = show(<QuakeFeed />);
    expect(await screen.findByText(/Showing cached USGS data from/)).toBeTruthy();
    first.unmount();
    h.run.mockResolvedValue({ data: { ok: false, error: 'down' } });
    show(<QuakeFeed />);
    expect(await screen.findByText(/feed is unavailable right now/)).toBeTruthy();
    expect(screen.queryByText('No events in this feed.')).toBeNull();
  });

  it('reports what saving the day\'s quakes did, including a refusal', async () => {
    answer([]);
    show(<QuakeFeed />);
    fireEvent.click(screen.getByText('Ingest to substrate'));
    expect(await screen.findByText('Saved 1 new event · 4 already there.')).toBeTruthy();
    h.run.mockResolvedValue(ok({ ingested: 0, skipped: 5 }));
    fireEvent.click(screen.getByText('Ingest to substrate'));
    expect(await screen.findByText('No new events — 5 already tracked.')).toBeTruthy();
    h.run.mockResolvedValue({ data: { ok: false, error: 'Sign in first' } });
    fireEvent.click(screen.getByText('Ingest to substrate'));
    expect(await screen.findByText('Sign in first')).toBeTruthy();
    h.run.mockRejectedValue(new Error('No connection'));
    fireEvent.click(screen.getByText('Ingest to substrate'));
    expect(await screen.findByText('No connection')).toBeTruthy();
  });
});

describe('FitnessFeed', () => {
  it('is not there at all while community posts are off', () => {
    h.redditOn = false;
    expect(show(<FitnessFeed />).container.textContent).toBe('');
    expect(h.reddit).not.toHaveBeenCalled();
  });

  it('lists posts with their totals and follows the pickers', async () => {
    h.reddit.mockResolvedValue({ cached: true, stale: true, posts: [
      { id: 'a', title: 'First pull-up', permalink: '/r/Fitness/a', author: 'sam', score: 1200, num_comments: 30, link_flair_text: 'Win' },
      { id: 'b', title: 'Sore knees', permalink: '/r/Fitness/b', author: 'kit', score: 5, num_comments: 2 },
    ] });
    show(<FitnessFeed />);
    expect((await screen.findByText('First pull-up')).closest('a')!.getAttribute('href')).toBe('https://reddit.com/r/Fitness/a');
    expect([tile('Posts'), tile('Upvotes'), tile('Comments')]).toEqual(['2', '1,205', '32']);
    expect(screen.getByText('cached · may be stale')).toBeTruthy();
    const [sub, win] = screen.getAllByRole('combobox');
    fireEvent.change(sub, { target: { value: 'yoga' } });
    fireEvent.change(win, { target: { value: 'month' } });
    await waitFor(() => expect(h.reddit).toHaveBeenLastCalledWith({ sub: 'yoga', window: 'month' }));
  });

  it('tells an empty list from a failed one', async () => {
    h.reddit.mockResolvedValue({ cached: false, stale: false, posts: [] });
    const first = show(<FitnessFeed />);
    expect(await screen.findByText('No posts.')).toBeTruthy();
    first.unmount();
    h.reddit.mockRejectedValue(new Error('403'));
    show(<FitnessFeed />);
    expect((await screen.findByRole('status')).textContent).toBe('Community feed unavailable.');
    expect(screen.queryByText('No posts.')).toBeNull();
  });
});

describe('FeedItemsPanel', () => {
  it('lists what the feed brought in, and keeps the list if a refresh fails', async () => {
    h.run.mockResolvedValue(ok({ items: [{ dtuId: 'd1', code: '0123', name: 'Hand soap', brands: 'Oak & Co', source: 'obf', ingestedAt: '' }] }));
    render(<FeedItemsPanel />);
    expect(await screen.findByText('Hand soap')).toBeTruthy();
    expect(screen.getByText('1 item')).toBeTruthy();
    expect(screen.getByText('Oak & Co')).toBeTruthy();
    h.run.mockRejectedValue(new Error('offline'));
    fireEvent.click(screen.getByText('Refresh'));
    await waitFor(() => expect(h.run).toHaveBeenCalledTimes(2));
    expect(screen.getByText('Hand soap')).toBeTruthy();
  });

  it('says how to fill it when it is empty', async () => {
    h.run.mockResolvedValue(ok({ items: [] }));
    render(<FeedItemsPanel />);
    expect(screen.getByText(/Get the live product feed above/)).toBeTruthy();
    expect(await screen.findByText('0 items')).toBeTruthy();
  });
});

describe('SubLensQuickNav', () => {
  it('looks tools up only once, when first opened', async () => {
    h.children.mockResolvedValue(['algebra', 'geometry']);
    render(<SubLensQuickNav lensId="math" />);
    expect(h.children).not.toHaveBeenCalled();
    const toggle = screen.getByRole('button', { name: /Related tools/ });
    fireEvent.click(toggle);
    expect(await screen.findByText('card algebra')).toBeTruthy();
    expect(screen.getByText('(2)')).toBeTruthy();
    fireEvent.click(toggle);
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(h.children).toHaveBeenCalledTimes(1);
  });

  it('says so when there is nothing related', async () => {
    h.children.mockResolvedValue([]);
    render(<SubLensQuickNav lensId="math" defaultOpen />);
    expect(await screen.findByText('Nothing else here yet.')).toBeTruthy();
  });
});
