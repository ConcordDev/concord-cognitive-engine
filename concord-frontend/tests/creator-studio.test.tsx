/**
 * Creator — Creator Studio v2 frontend pins (approved look
 * 2026-12-22 17:41 ET; Fan Club v1 rejected). Tabs once; creation
 * filters reconcile; counters operator-recorded; feedback replies
 * recorded-not-sent; sales per-currency halves, record only; profile
 * draft vs visitor-published; audience entered/not live; media kit
 * source+date per line.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const lensRun = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ lensRun }));

import CreatorStudio from '@/components/creator/CreatorStudio';

const ok = (result: any, note?: string) =>
  Promise.resolve({ data: { ok: true, result: { ok: true, result, note } } });

const board = {
  settings: { currency: 'USD' },
  creations: [
    { id: 'c1', title: 'Golden Hour Loops', format: 'video', platform: 'YouTube', stage: 'published', views: 1200, clicks: 120, conversions: 12, citations: 3, notes: 'Sunset set', scheduledDate: null, publishedAt: '2026-12-20T12:00:00Z', createdAt: '2026-12-20T00:00:00Z' },
    { id: 'c2', title: 'Studio Diaries', format: 'post', platform: 'Concord', stage: 'scheduled', views: 0, clicks: 0, conversions: 0, citations: 0, notes: '', scheduledDate: '2026-12-28', publishedAt: null, createdAt: '2026-12-21T00:00:00Z' },
    { id: 'c3', title: 'Loop Breakdown', format: 'article', platform: null, stage: 'scripted', views: 0, clicks: 0, conversions: 0, citations: 0, notes: '', scheduledDate: null, publishedAt: null, createdAt: '2026-12-22T00:00:00Z' },
    { id: 'c4', title: 'Night Drive Sketch', format: 'short', platform: null, stage: 'idea', views: 0, clicks: 0, conversions: 0, citations: 0, notes: '', scheduledDate: null, publishedAt: null, createdAt: '2026-12-23T00:00:00Z' },
  ],
  byStage: { idea: 1, scripted: 1, in_production: 0, scheduled: 1, published: 1 },
  feedback: {
    total: 3, open: 2,
    byCategory: { praise: 1, request: 1, question: 1, other: 0 },
    comments: [
      { id: 'f1', author: 'Maya R.', body: 'The sunset loop carried my whole evening.', category: 'praise', status: 'open', contentId: 'c1', reply: null, pinned: false, at: '2026-12-23T12:00:00Z' },
      { id: 'f2', author: 'Jon P.', body: 'Please post the chord chart.', category: 'request', status: 'open', contentId: 'c1', reply: null, pinned: false, at: '2026-12-23T13:00:00Z' },
      { id: 'f3', author: 'Ana L.', body: 'Which synth is that?', category: 'question', status: 'replied', contentId: null, reply: 'A borrowed Juno.', pinned: false, at: '2026-12-23T14:00:00Z' },
    ],
    note: 'Feedback recorded here.',
  },
  sales: {
    entries: [
      { id: 's1', amount: 214, currency: 'USD', sourceKind: 'concord', source: 'merch', note: 'Golden Hour Loops', date: '2026-12-22' },
      { id: 's2', amount: 96, currency: 'USD', sourceKind: 'elsewhere', source: 'tips', note: 'Live set', date: '2026-12-21' },
      { id: 's3', amount: 50, currency: 'EUR', sourceKind: 'elsewhere', source: 'sponsorship', note: 'EU sponsor', date: '2026-12-20' },
      { id: 's4', amount: 10, currency: null, sourceKind: null, source: 'other', note: 'Legacy entry', date: '2026-11-01' },
    ],
    byCurrency: [
      { currency: 'USD', concord: 214, elsewhere: 96, unstated: 0, total: 310, count: 2 },
      { currency: 'EUR', concord: 0, elsewhere: 50, unstated: 0, total: 50, count: 1 },
      { currency: '', concord: 0, elsewhere: 0, unstated: 10, total: 10, count: 1 },
    ],
  },
  audience: {
    platforms: [{ id: 'p1', name: 'Instagram', handle: '@mara', followers: 3410, growth: 410, latestDate: '2026-12-01', snapshots: 2 }],
    outsideTotal: 3410,
    note: 'Outside audience is entered/imported snapshots. Nothing here is pulled live.',
  },
  profile: {
    draft: { displayName: 'Mara Ellis', bio: 'New bio not public yet.', links: ['https://example.com/mara'], featuredContentIds: ['c1'], savedAt: '2026-12-24T00:00:00Z' },
    published: { displayName: 'Mara E.', bio: 'Old public bio.', links: [], featuredContentIds: [] },
    publishedAt: '2026-12-10T12:00:00Z',
    dirty: true,
  },
  tiers: [{ id: 't1', name: 'Front Row', priceMonthly: 8, perks: ['monthly post'], activeSubscribers: 1 }],
  subscriptions: [{ id: 'sub1', supporter: 'Rae', tierId: 't1', tierName: 'Front Row', status: 'active' }],
  supportersNote: 'Supporters you recorded — charging supporters is not open yet, so tier prices are stated prices, not charges, and no MRR is claimed as income.',
  payouts: [{ id: 'pay1', amount: 96, method: 'bank', status: 'completed', reference: 'EXT-1', at: '2026-12-21T12:00:00Z' }],
  payoutsNote: 'Payout ledger is your record of money received elsewhere. Concord pays nothing out here; completed means you recorded it completed.',
  queue: [{ id: 'q1', title: 'Studio Diaries launch', status: 'scheduled', releaseAt: '2026-12-28T15:00:00Z', contentId: 'c2' }],
  goal: null,
  concord: { dtuCount: 5, publishedDtus: 2 },
  demographics: [
    { id: 'd1', segment: 'referral', label: 'YouTube', count: 70, date: '2026-12-01', at: '2026-12-01T00:00:00Z' },
    { id: 'd2', segment: 'referral', label: 'Instagram', count: 30, date: '2026-12-01', at: '2026-12-01T00:00:00Z' },
  ],
};

beforeEach(() => {
  lensRun.mockReset();
  lensRun.mockImplementation((spec: any) => {
    const name = spec.action;
    if (name === 'studio-board') return ok(board);
    if (name === 'studio-media-kit') return ok({
      filename: 'creator-media-kit.txt', builtAt: '2026-12-24T12:00:00Z',
      text: 'Mara E. — Media Kit',
      lines: [
        { label: 'Published creations', value: '1', source: 'Creator Studio records', asOf: '2026-12-24' },
        { label: 'Outside audience (entered/imported)', value: '3410', source: 'Instagram latest snapshot 2026-12-01', asOf: '2026-12-24' },
      ],
    });
    return ok({});
  });
});

describe('Creator Studio v2', () => {
  it('tabs once; overview counts and sales halves reconcile, no Fan Club', async () => {
    render(<CreatorStudio />);
    expect(await screen.findByText('Golden Hour Loops')).toBeTruthy();
    for (const label of ['Overview', 'Creations', 'Feedback', 'Sales', 'Listings', 'Royalties', 'Public profile', 'Plan', 'Audience', 'Media kit']) {
      expect(screen.getAllByRole('button', { name: label })).toHaveLength(1);
    }
    expect(screen.queryByText(/Fan Club/)).toBeNull();
    expect(screen.getByText(/USD 310\.00/)).toBeTruthy();
    expect(screen.getByText(/On Concord USD 214\.00 · received elsewhere — you entered USD 96\.00/)).toBeTruthy();
    expect(screen.getAllByText(/EUR 50\.00/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Payments are not open yet/)).toBeTruthy();
    expect(screen.getByText(/draft changes not published yet/)).toBeTruthy();
  });

  it('creations filter drafts = idea+making; counters stated as recorded', async () => {
    render(<CreatorStudio />);
    await screen.findByText('Golden Hour Loops');
    fireEvent.click(screen.getByRole('button', { name: 'Creations' }));
    fireEvent.click(screen.getByRole('button', { name: 'Drafts' }));
    expect(screen.getByText('Loop Breakdown')).toBeTruthy();
    expect(screen.getByText('Night Drive Sketch')).toBeTruthy();
    expect(screen.queryByText('Golden Hour Loops')).toBeNull();
    expect(screen.getAllByText(/counters as recorded by you/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/counters as recorded by you — not audience/).length).toBeGreaterThanOrEqual(1);
  });

  it('feedback categories sum; reply is recorded, not sent', async () => {
    render(<CreatorStudio />);
    await screen.findByText('Golden Hour Loops');
    fireEvent.click(screen.getByRole('button', { name: 'Feedback' }));
    expect(screen.getByText(/Praise 1 · Requests 1 ·\s*Questions 1 · Other 0 = 3 recorded/)).toBeTruthy();
    expect(screen.getByText(/Replies are recorded here, not sent/)).toBeTruthy();
    expect(screen.getByText(/Your recorded reply: A borrowed Juno\./)).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Record reply' })).toHaveLength(3);
  });

  it('sales room: per-currency entries, supporters/payouts record-only, no withdraw/buy button', async () => {
    render(<CreatorStudio />);
    await screen.findByText('Golden Hour Loops');
    fireEvent.click(screen.getByRole('button', { name: 'Sales' }));
    expect(screen.getByText(/Recorded entries · 4/)).toBeTruthy();
    expect(screen.getByText('Half not stated')).toBeTruthy();
    expect(screen.getByText(/charging supporters is not open yet/)).toBeTruthy();
    expect(screen.getByText(/Concord pays nothing out here/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /withdraw|buy now|charge/i })).toBeNull();
  });

  it('profile draft preview differs from visitor preview until publish', async () => {
    render(<CreatorStudio />);
    await screen.findByText('Golden Hour Loops');
    fireEvent.click(screen.getByRole('button', { name: 'Public profile' }));
    expect(screen.getByText('Draft preview')).toBeTruthy();
    expect(screen.getAllByText('New bio not public yet.')).toHaveLength(2); // editor + draft preview
    fireEvent.click(screen.getByLabelText(/Preview as visitor/));
    expect(screen.getAllByText('Preview as visitor').length).toBeGreaterThanOrEqual(2); // heading + toggle
    expect(screen.getByText('Old public bio.')).toBeTruthy();
    expect(screen.getAllByText('New bio not public yet.')).toHaveLength(1); // editor only; visitor preview shows published
    expect(screen.getByText(/Profile changes go live only when publishing is confirmed/)).toBeTruthy();
  });

  it('profile preview makes only https links clickable', async () => {
    const withBadLink = {
      ...board,
      profile: { ...board.profile, draft: { ...board.profile.draft, links: ['https://example.com/mara', 'javascript:alert(1)'] } },
    };
    lensRun.mockImplementation((spec: any) => (spec.action === 'studio-board' ? ok(withBadLink) : ok({})));
    render(<CreatorStudio />);
    await screen.findByText('Golden Hour Loops');
    fireEvent.click(screen.getByRole('button', { name: 'Public profile' }));
    const good = screen.getByRole('link', { name: 'https://example.com/mara' });
    expect(good.getAttribute('href')).toBe('https://example.com/mara');
    expect(screen.queryByRole('link', { name: 'javascript:alert(1)' })).toBeNull();
    expect(screen.getByText('javascript:alert(1)').tagName).toBe('SPAN');
  });
  it('plan lanes, audience halves/segments, media kit source+date', async () => {
    render(<CreatorStudio />);
    await screen.findByText('Golden Hour Loops');
    fireEvent.click(screen.getByRole('button', { name: 'Plan' }));
    expect(screen.getByRole('button', { name: 'Mark as posted' })).toBeTruthy();
    expect(screen.getByText(/nothing posts to outside platforms/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Audience' }));
    expect(screen.getByText(/Nothing here is pulled live/)).toBeTruthy();
    expect(screen.getByText(/growth \+410 since first of 2/)).toBeTruthy();
    expect(screen.getByText(/70% of logged/)).toBeTruthy();
    expect(screen.getByText(/Cards on Concord 5 \(2 published\), counted on their own/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Media kit' }));
    fireEvent.click(screen.getByRole('button', { name: 'Build media kit' }));
    expect(await screen.findByText(/Published creations: 1/)).toBeTruthy();
    expect(screen.getByText(/Source: Instagram latest snapshot 2026-12-01 · as of 2026-12-24/)).toBeTruthy();
  });
  it('removing a platform asks first; Keep leaves it and calls nothing', async () => {
    render(<CreatorStudio />);
    expect(await screen.findByText('Golden Hour Loops')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Audience' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    expect(screen.getByRole('alertdialog', { name: 'Remove Instagram and its snapshots?' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(lensRun.mock.calls.some(([spec]: any[]) => spec.action === 'platform-delete')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(lensRun.mock.calls.some(([spec]: any[]) => spec.action === 'platform-delete' && spec.input?.id === 'p1')).toBe(true);
  });

  it('every call is an inlineError spec (refusals in words, no raw toast)', async () => {
    render(<CreatorStudio />);
    await screen.findByText('Golden Hour Loops');
    fireEvent.click(screen.getByRole('button', { name: 'Media kit' }));
    expect(lensRun.mock.calls.length).toBeGreaterThan(0);
    for (const [spec] of lensRun.mock.calls) {
      expect(spec).toMatchObject({ domain: 'creator', inlineError: true });
      expect(typeof spec.action).toBe('string');
    }
  });
});
