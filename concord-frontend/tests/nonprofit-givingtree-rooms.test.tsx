import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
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

const fill = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const sent = (action: string) => h.calls.filter((c) => c.action === action);
async function openRoom(name: string) {
  fireEvent.click(await screen.findByRole('button', { name }));
}

describe('Giving Tree rooms send what the forms hold', () => {
  it('Campaigns: plant a campaign, record a donation, set a goal, delete only after confirm', async () => {
    render(<GivingTree />);
    await screen.findByText('Giving Tree — overview');
    expect(screen.getByTestId('gt-total-raised').textContent).toMatch(/Raised for campaigns: \$?400(\.00)? from 3 donations/);
    await openRoom('Campaigns');
    fill('Campaign name', 'Winter coat drive');
    fill('Campaign goal', '1500');
    fireEvent.click(screen.getByRole('button', { name: 'Plant campaign' }));
    await waitFor(() => expect(sent('campaign-create')).toHaveLength(1));
    expect(sent('campaign-create')[0].input).toMatchObject({ name: 'Winter coat drive', goal: 1500 });

    fill('Donation amount', '40');
    fill('Donation donor name', 'Lee');
    fireEvent.click(screen.getByRole('button', { name: 'Record confirmed donation' }));
    await waitFor(() => expect(sent('donation-log')).toHaveLength(1));
    expect(sent('donation-log')[0].input).toMatchObject({ amount: 40 });

    fill('Campaign goal update', '2000');
    fireEvent.click(screen.getByRole('button', { name: 'Set goal' }));
    await waitFor(() => expect(sent('campaign-update').length).toBeGreaterThan(0));

    const del = screen.getAllByRole('button', { name: /Delete campaign/ })[0];
    fireEvent.click(del);
    expect(sent('campaign-delete')).toHaveLength(0);
    expect(del).toHaveTextContent('Confirm delete campaign');
    fireEvent.click(del);
    await waitFor(() => expect(sent('campaign-delete')).toHaveLength(1));
  });

  it('Donors: file a donor, record a gift and a pledge, preview a message', async () => {
    render(<GivingTree />);
    await openRoom('Donors');
    fill('Donor name', 'Rae');
    fireEvent.click(screen.getByRole('button', { name: 'File donor' }));
    await waitFor(() => expect(sent('donor-create')).toHaveLength(1));
    expect(sent('donor-create')[0].input).toMatchObject({ name: 'Rae' });

    fill('Gift amount', '75');
    fireEvent.click(screen.getByRole('button', { name: 'Record confirmed gift' }));
    await waitFor(() => expect(sent('donor-gift-log')).toHaveLength(1));
    expect(sent('donor-gift-log')[0].input).toMatchObject({ amount: 75 });

    fill('Pledge amount', '20');
    fireEvent.click(screen.getByRole('button', { name: 'File pledge record' }));
    await waitFor(() => expect(sent('pledge-create')).toHaveLength(1));
    expect(sent('pledge-create')[0].input).toMatchObject({ amount: 20 });

    fill('Message kind', 'custom');
    fill('Message subject', 'Thank you');
    fill('Message body', 'Your coat gift arrived.');
    fireEvent.click(screen.getByRole('button', { name: 'Preview message' }));
    await waitFor(() => expect(sent('comm-compose')).toHaveLength(1));
    expect(sent('comm-compose')[0].input).toMatchObject({ donorId: 'dnr1', kind: 'custom', subject: 'Thank you' });
    expect(sent('comm-send')).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'Delete donor Ana TEST' }));
    expect(sent('donor-delete')).toHaveLength(0);
  });

  it('Giving page: file a draft page and record a gift received elsewhere', async () => {
    render(<GivingTree />);
    await openRoom('Giving page');
    fill('Giving page headline', 'Coats for kids');
    fill('Giving page goal', '800');
    fireEvent.click(screen.getByRole('button', { name: 'File draft page' }));
    await waitFor(() => expect(sent('donation-page-create')).toHaveLength(1));
    expect(sent('donation-page-create')[0].input).toMatchObject({ title: 'Coats for kids' });

    fill('Page gift amount', '25');
    fireEvent.click(screen.getByRole('button', { name: 'Record page gift received' }));
    await waitFor(() => expect(sent('donation-page-give')).toHaveLength(1));
    expect(sent('donation-page-give')[0].input).toMatchObject({ amount: 25 });
  });

  it('Grants: file a grant record and add its report reminder to the calendar', async () => {
    render(<GivingTree />);
    await openRoom('Grants');
    fill('Grant name', 'Coat grant');
    fill('Grant funder', 'Town fund');
    fill('Grant amount recorded', '3000');
    fill('Grant deliverables', 'Report\nPhotos');
    fireEvent.click(screen.getByRole('button', { name: 'File grant record' }));
    await waitFor(() => expect(sent('givingtree-grant-create')).toHaveLength(1));
    expect(sent('givingtree-grant-create')[0].input).toMatchObject({ name: 'Coat grant', funder: 'Town fund' });

    fireEvent.click(screen.getAllByRole('button', { name: 'Add report reminder to Calendar' })[0]);
    await waitFor(() => expect(sent('givingtree-calendar')).toHaveLength(1));
  });

  it('Volunteers: sign up, schedule a shift, log hours', async () => {
    render(<GivingTree />);
    await openRoom('Volunteers');
    fill('Volunteer name', 'Jo');
    fill('Volunteer skills', 'sorting, driving');
    fireEvent.click(screen.getByRole('button', { name: 'Sign up volunteer' }));
    await waitFor(() => expect(sent('volunteer-signup')).toHaveLength(1));
    expect(sent('volunteer-signup')[0].input).toMatchObject({ name: 'Jo' });

    fill('Shift role', 'Sorter');
    fill('Shift date', '2027-01-09');
    fireEvent.click(screen.getByRole('button', { name: 'Schedule shift' }));
    await waitFor(() => expect(sent('shift-schedule')).toHaveLength(1));
    expect(sent('shift-schedule')[0].input).toMatchObject({ volunteerId: 'vol1', role: 'Sorter' });

    fill('Hours to log for Sam TEST Driver', '2');
    fireEvent.click(screen.getByRole('button', { name: 'Log hours' }));
    await waitFor(() => expect(sent('shift-log-hours')).toHaveLength(1));
    expect(sent('shift-log-hours')[0].input).toMatchObject({ volunteerId: 'vol1', shiftId: 'sh1', hours: 2 });
  });

  it('Receipts: issue a receipt, run the thank-you sweep, build an annual statement', async () => {
    render(<GivingTree />);
    await openRoom('Receipts');
    fireEvent.click(screen.getByRole('button', { name: /Generate receipt for Ana TEST/ }));
    await waitFor(() => expect(sent('receipt-generate')).toHaveLength(1));
    expect(sent('receipt-generate')[0].input).toEqual({ donorId: 'dnr1', giftId: 'g1' });

    fireEvent.click(screen.getByRole('button', { name: 'Run thank-you sweep' }));
    await waitFor(() => expect(sent('thankyou-run')).toHaveLength(1));

    fill('Annual statement year', '2026');
    fireEvent.click(screen.getByRole('button', { name: 'Download annual statement' }));
    await waitFor(() => expect(sent('receipt-annual')).toHaveLength(1));
    expect(sent('receipt-annual')[0].input).toMatchObject({ donorId: 'dnr1', year: 2026 });
  });

  it('Campaigns: file an event and export the tree', async () => {
    render(<GivingTree />);
    await openRoom('Campaigns');
    fill('Event name', 'Coat swap night');
    fill('Event date', '2027-01-16');
    fill('Event goal', '300');
    fireEvent.click(screen.getByRole('button', { name: 'File event' }));
    await waitFor(() => expect(sent('event-create')).toHaveLength(1));
    expect(sent('event-create')[0].input).toMatchObject({ name: 'Coat swap night' });
    fireEvent.click(screen.getByRole('button', { name: 'Export giving tree JSON' }));
    await waitFor(() => expect(sent('givingtree-export')).toHaveLength(1));
    const file = new File(['{"campaigns":[]}'], 'givingtree.json', { type: 'application/json' });
    fireEvent.change(screen.getByLabelText('Choose a giving tree file'), { target: { files: [file] } });
    await waitFor(() => expect((screen.getByLabelText('Import giving tree JSON') as HTMLTextAreaElement).value).toBe('{"campaigns":[]}'));
  });

  it('Grants: search the public nonprofit register and look up an EIN; delete asks first', async () => {
    render(<GivingTree />);
    await openRoom('Grants');
    fill('Search nonprofit organisations', 'food bank');
    fireEvent.click(screen.getByRole('button', { name: 'Search ProPublica' }));
    await waitFor(() => expect(sent('search-orgs')).toHaveLength(1));
    expect(sent('search-orgs')[0].input).toMatchObject({ query: 'food bank' });
    fill('Lookup EIN', '131624100');
    fireEvent.click(screen.getByRole('button', { name: 'Look up EIN' }));
    await waitFor(() => expect(sent('lookup-org-by-ein')).toHaveLength(1));
    const del = screen.getByRole('button', { name: /Delete grant/ });
    fireEvent.click(del);
    expect(sent('givingtree-grant-delete')).toHaveLength(0);
    fireEvent.click(del);
    await waitFor(() => expect(sent('givingtree-grant-delete')).toHaveLength(1));
  });

  it('Volunteers: add a shift to the calendar; delete asks first', async () => {
    render(<GivingTree />);
    await openRoom('Volunteers');
    fireEvent.click(screen.getByRole('button', { name: 'Add shift to Calendar' }));
    await waitFor(() => expect(sent('givingtree-calendar')).toHaveLength(1));
    expect(sent('givingtree-calendar')[0].input).toEqual({ kind: 'shift', id: 'sh1' });
    const del = screen.getByRole('button', { name: 'Delete volunteer Sam TEST' });
    fireEvent.click(del);
    expect(sent('volunteer-delete')).toHaveLength(0);
    fireEvent.click(del);
    await waitFor(() => expect(sent('volunteer-delete')).toHaveLength(1));
  });

  it('Giving page: deleting the draft asks first', async () => {
    render(<GivingTree />);
    await openRoom('Giving page');
    const del = screen.getAllByRole('button', { name: /Delete (giving )?page/ })[0];
    fireEvent.click(del);
    expect(sent('donation-page-delete')).toHaveLength(0);
    fireEvent.click(del);
    await waitFor(() => expect(sent('donation-page-delete')).toHaveLength(1));
  });

  it('Giving page: edits are saved when a field is left', async () => {
    render(<GivingTree />);
    await openRoom('Giving page');
    const headline = screen.getByLabelText('Edit giving page headline');
    fireEvent.change(headline, { target: { value: 'Help the pantry this winter' } });
    fireEvent.blur(headline);
    const amounts = screen.getByLabelText('Edit suggested amounts');
    fireEvent.change(amounts, { target: { value: '15, 30' } });
    fireEvent.blur(amounts);
    await waitFor(() => expect(sent('donation-page-update')).toHaveLength(2));
    expect(sent('donation-page-update')[0].input).toEqual({ id: 'pg1', title: 'Help the pantry this winter' });
    expect(sent('donation-page-update')[1].input).toEqual({ id: 'pg1', suggestedAmounts: [15, 30] });
  });

  it('Donors: a pledge record is paused, given an offline installment, or cancelled, with no charge made', async () => {
    const pledge = { id: 'pl1', amount: 20, frequency: 'monthly', fund: 'General', status: 'active', payments: 0, paid: 0, nextDue: '2027-01-15' };
    board.donors[0].pledges = [pledge] as any;
    try {
      render(<GivingTree />);
      await openRoom('Donors');
      fireEvent.click(await screen.findByRole('button', { name: 'Record offline installment for Ana TEST' }));
      await waitFor(() => expect(sent('pledge-charge')).toHaveLength(1));
      expect(sent('pledge-charge')[0].input).toEqual({ donorId: 'dnr1', pledgeId: 'pl1', method: 'check' });
      fireEvent.click(screen.getByRole('button', { name: 'Pause pledge for Ana TEST' }));
      await waitFor(() => expect(sent('pledge-update')).toHaveLength(1));
      expect(sent('pledge-update')[0].input).toMatchObject({ status: 'paused' });
      fireEvent.click(screen.getByRole('button', { name: 'Cancel pledge for Ana TEST' }));
      await waitFor(() => expect(sent('pledge-cancel')).toHaveLength(1));
    } finally {
      board.donors[0].pledges = [];
    }
  });
});
