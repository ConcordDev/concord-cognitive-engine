/**
 * Creator — Creator Studio v2 frontend pins (approved look
 * 2026-12-22 17:41 ET; Fan Club v1 rejected). Tabs once; creation
 * filters reconcile; counters operator-recorded; feedback replies
 * recorded-not-sent; sales per-currency halves, record only; profile
 * draft vs visitor-published; audience entered/not live; media kit
 * source+date per line.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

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

const byId = (id: string) => document.getElementById(id) as HTMLInputElement;
const set = (id: string, value: string) => fireEvent.change(byId(id), { target: { value } });
const sent = (action: string) => lensRun.mock.calls.map((c) => c[0]).filter((s: any) => s.action === action);
async function openRoom(name: string) {
  render(<CreatorStudio />);
  await screen.findByText('Golden Hour Loops');
  fireEvent.click(screen.getByRole('button', { name }));
}
const submit = (id: string) => fireEvent.submit(byId(id).closest('form')!);

describe('Creator Studio rooms send what the forms hold', () => {
  it('Creations: add a creation', async () => {
    await openRoom('Creations');
    set('creation-title', 'Night Drive Cut');
    submit('creation-title');
    await waitFor(() => expect(sent('content-add')).toHaveLength(1));
    expect(sent('content-add')[0].input).toMatchObject({ title: 'Night Drive Cut' });
  });

  it('Feedback: record a comment', async () => {
    await openRoom('Feedback');
    set('fb-author', 'Rae');
    set('fb-body', 'Loved the sunset loop.');
    submit('fb-author');
    await waitFor(() => expect(sent('comment-add')).toHaveLength(1));
    expect(sent('comment-add')[0].input).toMatchObject({ author: 'Rae', body: 'Loved the sunset loop.' });
  });

  it('Sales: tiers, supporters, payouts and sales are recorded, never charged', async () => {
    await openRoom('Sales');
    set('tier-name', 'Backstage');
    set('tier-price', '12');
    submit('tier-name');
    await waitFor(() => expect(sent('membership-tier-add')).toHaveLength(1));
    expect(sent('membership-tier-add')[0].input).toMatchObject({ name: 'Backstage', priceMonthly: 12 });

    set('sub-tier', 't1');
    set('sub-name', 'Kim');
    submit('sub-name');
    await waitFor(() => expect(sent('subscription-add')).toHaveLength(1));
    expect(sent('subscription-add')[0].input).toMatchObject({ tierId: 't1', supporter: 'Kim' });

    set('pay-amount', '40');
    submit('pay-amount');
    await waitFor(() => expect(sent('payout-record')).toHaveLength(1));
    expect(sent('payout-record')[0].input).toMatchObject({ amount: 40 });

    set('sale-amount', '18');
    submit('sale-amount');
    await waitFor(() => expect(sent('studio-revenue-add')).toHaveLength(1));
    expect(sent('studio-revenue-add')[0].input).toMatchObject({ amount: 18 });
    for (const a of ['checkout', 'charge', 'withdraw', 'stripe']) {
      expect(lensRun.mock.calls.some((c) => String(c[0].action).includes(a))).toBe(false);
    }
  });

  it('Public profile: save the draft', async () => {
    await openRoom('Public profile');
    set('profile-name', 'Mara Ellis');
    set('profile-links', 'https://example.com/mara');
    submit('profile-name');
    await waitFor(() => expect(sent('studio-profile-save')).toHaveLength(1));
    expect(sent('studio-profile-save')[0].input).toMatchObject({ displayName: 'Mara Ellis', links: ['https://example.com/mara'] });
  });

  it('Plan: queue a reminder and set a goal', async () => {
    await openRoom('Plan');
    set('queue-title', 'Teaser post');
    set('queue-when', '2027-01-08T10:00');
    submit('queue-title');
    await waitFor(() => expect(sent('publish-queue-add')).toHaveLength(1));
    expect(sent('publish-queue-add')[0].input).toMatchObject({ title: 'Teaser post' });

    set('goal-target', '5000');
    submit('goal-target');
    await waitFor(() => expect(sent('creator-goal-set')).toHaveLength(1));
    expect(sent('creator-goal-set')[0].input).toMatchObject({ target: 5000 });
  });

  it('Audience: add a platform, log a snapshot and a segment', async () => {
    await openRoom('Audience');
    set('platform-name', 'TikTok');
    set('platform-handle', '@mara');
    submit('platform-name');
    await waitFor(() => expect(sent('platform-add')).toHaveLength(1));
    expect(sent('platform-add')[0].input).toMatchObject({ name: 'TikTok', handle: '@mara' });

    set('snap-platform', 'p1');
    set('snap-followers', '3600');
    submit('snap-followers');
    await waitFor(() => expect(sent('audience-log')).toHaveLength(1));
    expect(sent('audience-log')[0].input).toMatchObject({ platformId: 'p1', followers: 3600 });

    set('demo-label', 'Newsletter');
    set('demo-count', '12');
    submit('demo-label');
    await waitFor(() => expect(sent('audience-demographic-log')).toHaveLength(1));
    expect(sent('audience-demographic-log')[0].input).toMatchObject({ label: 'Newsletter', count: 12 });
  });
});
