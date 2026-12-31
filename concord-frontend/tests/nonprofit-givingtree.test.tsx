import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import React from 'react';

const h = vi.hoisted(() => ({ failBoard: false, calls: [] as any[] }));

const board = {
  viewer: { signedIn: true },
  basisNote: 'Campaign, donor, giving-page and event totals are separate record bases that may overlap; they are never summed into one raised figure. Payments are not open here — amounts record giving received elsewhere.',
  retention: { rate: null, retained: 0, priorTotal: 0, currentTotal: 1, period: '2025-2026' },
  counts: {
    campaigns: 1, campaignsActive: 1, campaignRaised: 400, campaignDonations: 3,
    anonymousCampaignGifts: 1, donors: 2,
    primarySegments: { major: 0, recurring: 0, firstTime: 1, lapsed: 0, midLevel: 0, prospect: 1 },
    donorGiftTotal: 100, donorGifts: 1, pages: 1, pagesDraft: 1, pagesPublished: 0,
    pageRaised: 0, pledges: 0, pledgesActive: 0, pledgeMonthlyValue: 0,
    volunteers: 1, volunteerHours: 3, shiftsScheduled: 0, shiftsCompleted: 1,
    grants: 1, grantsOverdue: 0, grantsDueSoon: 1, events: 0, eventRaised: 0,
    teams: 0, receiptsReady: 1, receiptsIssued: 0, thankyouPending: 1,
    thankyouAcknowledged: 0, commsSent: 0, commsNotSent: 1,
  },
  campaigns: [{
    id: 'cmp1', name: 'Community Food Pantry TEST', goal: 1000, raised: 400,
    donorCount: 3, progressPct: 40, deadline: '2027-03-14', status: 'active',
    createdAt: '2026-12-24T00:00:00Z',
    donations: [{ id: 'd1', amount: 250, donor: 'Ana TEST', at: '2026-12-24T01:00:00Z' }],
  }],
  donors: [{
    id: 'dnr1', name: 'Ana TEST', email: '', phone: '', type: 'Individual', notes: '',
    gifts: [{ id: 'g1', amount: 100, fund: 'General', method: 'check', at: '2026-12-24T01:00:00Z', receiptIssued: false, ackSent: false }],
    comms: [], pledges: [], totalGiven: 100, giftCount: 1, avgGift: 100,
    lastGiftAt: '2026-12-24T01:00:00Z', primarySegment: 'firstTime', tags: ['first-time'],
  }, {
    id: 'dnr2', name: 'Prospect TEST', email: '', phone: '', type: 'Individual', notes: '',
    gifts: [], comms: [], pledges: [], totalGiven: 0, giftCount: 0, avgGift: 0,
    lastGiftAt: null, primarySegment: 'prospect', tags: ['prospect'],
  }],
  pages: [{
    id: 'pg1', title: 'Help the pantry TEST', slug: 'help-the-pantry-test',
    story: 'Stock the shelves TEST.', goal: 500, raised: 0, donorCount: 0,
    progressPct: 0, suggestedAmounts: [10, 25, 50], published: false, donations: [],
    acceptsOnlinePayments: false,
  }],
  pledges: [],
  volunteers: [{
    id: 'vol1', name: 'Sam TEST', email: '', skills: ['driving'], availability: 'Sat mornings',
    totalHours: 3, shifts: [{ id: 'sh1', role: 'Driver', date: '2026-12-26', startTime: '09:00', endTime: '12:00', scheduledHours: 3, loggedHours: 3, status: 'completed' }],
  }],
  volunteerRoles: [{ role: 'Driver', signups: 1, shifts: 1, loggedHours: 3 }],
  grants: [{
    id: 'grt1', name: 'Pantry grant TEST', funder: 'Marigold TEST', amount: 2000,
    status: 'reporting', reportDue: '2026-12-30', dueState: 'due_soon', daysRemaining: 6,
    deliverables: [{ label: 'Report TEST', status: 'pending' }, { label: 'Photos TEST', status: 'completed' }],
    metrics: [{ name: 'Meals', target: 100, actual: 40 }],
    deliverableProgress: 50, completedDeliverables: 1, totalDeliverables: 2,
  }],
  events: [],
  receiptQueue: [{
    giftId: 'g1', donorId: 'dnr1', donorName: 'Ana TEST', amount: 100,
    at: '2026-12-24T01:00:00Z', fund: 'General', method: 'check',
    receiptIssued: false, ackSent: false,
  }],
};

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (spec: any) => {
    h.calls.push(spec);
    if (spec.action === 'givingtree-board' && h.failBoard) {
      return { data: { ok: false, error: 'giving store offline' } };
    }
    if (spec.action === 'givingtree-board') return { data: { ok: true, result: board } };
    return { data: { ok: true, result: {} } };
  }),
}));

import GivingTree from '@/components/nonprofit/GivingTree';

beforeEach(() => {
  h.failBoard = false;
  h.calls = [];
});

describe('Nonprofit Giving Tree', () => {
  it('renders rooms once, payments banner, leaf caption, and reconciled bases', async () => {
    render(<GivingTree />);
    expect(await screen.findByText('Giving Tree — overview')).toBeInTheDocument();
    for (const room of ['Campaigns', 'Donors', 'Giving page', 'Grants', 'Volunteers', 'Receipts']) {
      expect(screen.getAllByRole('button', { name: room })).toHaveLength(1);
    }
    expect(screen.getByText(/Payments are not open yet — this is a record of giving, no money moves here/)).toBeInTheDocument();
    expect(screen.getByText(/A leaf appears only when a donation is confirmed/)).toBeInTheDocument();
    expect(screen.getByText(/Primary segments sum to 2 of 2 donors/)).toBeInTheDocument();
    expect(screen.getByText(/no prior-year donor basis yet — no rate claimed/)).toBeInTheDocument();
    expect(screen.queryByText(/68%|1,284|A\. Rivera/)).not.toBeInTheDocument();
    expect(screen.getByText(/1 ready \+ 0 issued = 1 donor gift/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Give \(preview/ })).toBeDisabled();
    expect(screen.queryByLabelText(/card number/i)).not.toBeInTheDocument();
  });

  it('publish dispatches donation-page-update and keeps payments-off copy', async () => {
    render(<GivingTree />);
    fireEvent.click(await screen.findByRole('button', { name: 'Publish giving page' }));
    await waitFor(() => expect(h.calls.some((c) => c.action === 'donation-page-update')).toBe(true));
    expect(h.calls.find((c) => c.action === 'donation-page-update')).toMatchObject({
      domain: 'nonprofit', action: 'donation-page-update', inlineError: true,
      input: { id: 'pg1', published: true },
    });
    expect(await screen.findByText(/Payments are still not open/)).toBeInTheDocument();
  });

  it('the Office lists the donor desk, campaigns, checks and filings', async () => {
    render(<GivingTree />);
    fireEvent.click(await screen.findByRole('button', { name: 'Office' }));
    const room = screen.getByRole('region', { name: 'Office' });
    for (const n of ['At a glance', 'Donor desk', 'Campaign manager', 'Quick checks', 'Look up a nonprofit']) {
      expect(within(room).getByText(n)).toBeInTheDocument();
    }
  });

  it('no starter amounts are filed for the organiser', async () => {
    render(<GivingTree />);
    await screen.findByText('Giving Tree — overview');
    fireEvent.click(screen.getByRole('button', { name: 'Giving page' }));
    expect(await screen.findByLabelText('Suggested amounts')).toHaveValue('');
  });

  it('donor edit wires donor-update with inlineError', async () => {
    render(<GivingTree />);
    fireEvent.click(await screen.findByRole('button', { name: 'Donors' }));
    const name = await screen.findByLabelText('Edit donor name');
    fireEvent.change(name, { target: { value: 'Ana Updated TEST' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save donor record' }));
    await waitFor(() => expect(h.calls.some((c) => c.action === 'donor-update')).toBe(true));
    expect(h.calls.find((c) => c.action === 'donor-update')).toMatchObject({
      domain: 'nonprofit', action: 'donor-update', inlineError: true,
      input: { id: 'dnr1', name: 'Ana Updated TEST' },
    });
  });

  it('board failure is an alert with a working Retry, not a silent empty tree', async () => {
    h.failBoard = true;
    render(<GivingTree />);
    expect(await screen.findByRole('alert')).toHaveTextContent('giving store offline');
    h.failBoard = false;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Giving Tree — overview')).toBeInTheDocument();
    expect(h.calls.filter((c) => c.action === 'givingtree-board')).toHaveLength(2);
  });
});
