/**
 * Marketing — The Campaign Board (Tier 2, money off, no dark patterns):
 *  - no-ad-spend chip; rooms once; lane counts reconcile to header total
 *  - no buy/boost/send/publish buttons, no prices or money budget fields
 *  - results only with source chip + basis; none before a recorded run
 *  - audience aggregate counts, consent shown, opt-outs honoured
 *  - budget is planned effort only; manifest REAL_WORKSPACE
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  api: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));

import CampaignBoard from '@/components/marketing/CampaignBoard';
import { LENS_MANIFESTS } from '@/lib/lenses/manifest';

const group = {
  id: 'g1', name: 'TEST subscribers', optedInCount: 115, optOutCount: 5,
  consentSource: 'Signup form on our site', consentDate: '2026-11-20',
  criteria: null, createdAt: '2026-11-20T00:00:00Z', lastOptOutAt: '2026-12-20T00:00:00Z',
};
const campaign = {
  id: 'c1', name: 'TEST Spring proof', goal: 'Tell subscribers about the spring release',
  contentType: 'post', channel: 'content', stage: 'in_review', stageLabel: 'In review',
  statusLine: 'In review', audienceGroupId: 'g1', audienceName: 'TEST subscribers',
  content: { title: 'Spring notes', body: 'Plain words about the release.', origin: 'human', originLabel: 'Written by you', humanApproved: true, studioRef: null, savedAt: '2026-12-21T00:00:00Z' },
  effortPlannedHours: 6, effortRecordedHours: 2.5, effortEntries: [],
  schedule: null, results: [],
  provenance: { sourceType: 'recorded', sourceLabel: 'Recorded by you' },
  stageHistory: [], createdAt: '2026-12-20T00:00:00Z', updatedAt: '2026-12-21T00:00:00Z', stageEnteredAt: '2026-12-21T00:00:00Z',
};
const draft = {
  ...campaign, id: 'c2', name: 'TEST Winter proof', stage: 'draft', stageLabel: 'Draft',
  statusLine: 'Draft', content: null, audienceGroupId: null, audienceName: null,
  results: [{
    id: 'r1', date: '2026-12-01', source: 'analytics', sourceLabel: 'Analytics',
    views: 200, saves: 10, clicks: 20, conversions: 4, priorCampaignName: 'TEST Autumn proof',
    rates: { saveRatePct: 5, clickRatePct: 10, conversionRatePct: 20, basis: 'Rates are of 200 recorded views; conversion rate is of 20 recorded clicks. Source: Analytics, run 2026-12-01.' },
    recordedAt: '2026-12-02T00:00:00Z',
  }],
};

function setBackend() {
  lensRunMock.mockReset();
  lensRunMock.mockImplementation((_d: string, action: string) => {
    const ok = (result: unknown) => Promise.resolve({ data: { ok: true, result, error: null } });
    if (action === 'board-list') return ok({
      campaigns: [campaign, draft], total: 2,
      lanes: [
        { id: 'draft', label: 'Draft', count: 1 },
        { id: 'in_review', label: 'In review', count: 1 },
        { id: 'approved', label: 'Approved', count: 0 },
        { id: 'scheduled', label: 'Scheduled', count: 0 },
        { id: 'run_recorded', label: 'Run recorded', count: 0 },
      ],
      nextStep: { campaignId: 'c1', label: 'Next: 1 campaign is waiting in review — start with the oldest, “TEST Spring proof”.' },
      audienceGroups: [group],
      audienceNote: 'Counts only — no per-person targeting. Groups may overlap, so counts are never summed into unique people. Opt-outs are honoured immediately in these counts.',
      effort: { plannedHours: 12, recordedHours: 2.5, label: 'Budget not open yet — planned effort only.' },
      abtests: [{
        id: 't1', name: 'TEST CTA',
        variantA: { label: 'Variant A', visitors: 100, conversions: 5, conversionRate: 5 },
        variantB: { label: 'Variant B', visitors: 100, conversions: 9, conversionRate: 9 },
        winner: 'b', liftPct: 80, verdict: 'not_enough_data', pValue: 0.27,
        method: 'two-proportion z-test (pooled, two-sided), significant at p < 0.05',
      }],
      moneyOffNote: 'No ad spend — nothing is bought here.',
    });
    return ok({});
  });
}

describe('Campaign Board', () => {
  beforeEach(() => setBackend());

  it('money-off chip, rooms once, lanes reconcile, no buy/boost/send buttons or prices', async () => {
    render(<CampaignBoard />);
    expect(await screen.findByText(/No ad spend — nothing is bought here/)).toBeTruthy();
    for (const room of ['Campaigns', 'Audience', 'Content', 'Results', 'Budget']) {
      expect(screen.getAllByRole('button', { name: new RegExp(`^${room}$`) })).toHaveLength(1);
    }
    expect(screen.getByText(/2 campaigns recorded/)).toBeTruthy();
    expect(screen.getByText(/Draft 1 \+ In review 1 \+ Approved 0 \+ Scheduled 0 \+ Run recorded 0 = 2/)).toBeTruthy();
    expect(screen.getByText(/waiting in review — start with the oldest/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /buy|boost|send now|publish now|checkout/i })).toBeNull();
    expect(document.body.textContent).not.toMatch(/\$\s?\d/);
  });

  it('selected rail: content, consent audience, no results before a run, effort only', async () => {
    render(<CampaignBoard />);
    expect(await screen.findByText('Spring notes')).toBeTruthy();
    expect(screen.getAllByText(/115 opted in/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Consent: Signup form on our site/)).toBeTruthy();
    expect(screen.getByText(/No results yet — results appear only after a recorded run/)).toBeTruthy();
    expect(screen.getByText(/6h planned · 2.5h recorded/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Approve$/ })).toBeTruthy();
  });

  it('audience room: proportional counts, overlap note, opt-outs honoured', async () => {
    render(<CampaignBoard />);
    await screen.findByText(/2 campaigns recorded/);
    fireEvent.click(screen.getByRole('button', { name: /^Audience$/ }));
    expect((await screen.findAllByText(/Groups may overlap/)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/no per-person targeting/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/5 opted out, honoured immediately/)).toBeTruthy();
    expect(screen.queryByLabelText(/email address|phone/i)).toBeNull();
  });

  it('results room: source chip, prior label, denominators; A/B not enough data', async () => {
    render(<CampaignBoard />);
    await screen.findByText(/2 campaigns recorded/);
    fireEvent.click(screen.getByRole('button', { name: /^Results$/ }));
    expect((await screen.findAllByText(/Source: Analytics/)).length).toBeGreaterThan(0);
    expect(screen.getByText(/Prior campaign: TEST Autumn proof/)).toBeTruthy();
    expect(screen.getByText(/Rates are of 200 recorded views/)).toBeTruthy();
    expect(screen.getByText(/Not enough data to call a winner/)).toBeTruthy();
    expect(screen.getByText(/two-proportion z-test/)).toBeTruthy();
  });

  it('budget room: planned effort only, no money fields', async () => {
    render(<CampaignBoard />);
    await screen.findByText(/2 campaigns recorded/);
    fireEvent.click(screen.getByRole('button', { name: /^Budget$/ }));
    expect(await screen.findByText(/Budget not open yet — planned effort only/)).toBeTruthy();
    expect(screen.queryByLabelText(/budget \(\$|spend|price/i)).toBeNull();
    expect(screen.getByLabelText(/Hours worked/)).toBeTruthy();
  });

  it('manifest is REAL_WORKSPACE with board actions, no send/ROI actions', () => {
    const m = (LENS_MANIFESTS as any[]).find((x) => x.domain === 'marketing');
    expect(m).toBeTruthy();
    expect(m.dataTier).toBe('REAL_WORKSPACE');
    expect(m.actions.join(' ')).not.toMatch(/send|publish|roi|boost/i);
    expect(m.emptyState.caption).toMatch(/No ad spend/);
  });
});
