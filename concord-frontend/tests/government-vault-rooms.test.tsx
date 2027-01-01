/// <reference types="@testing-library/jest-dom/vitest" />
// Government Town Clerk's Vault: each room sends what its forms hold.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
vi.mock('@/components/government/PaymentsPanel', () => ({ PaymentsPanel: () => <div>PaymentsPanel stub</div> }));
import { TownClerkVault } from '@/components/government/TownClerkVault';

const BOARD = {
  viewer: { signedIn: true },
  sandboxNote: 'Practice space — not an official government site. Nothing here is filed with any agency.',
  register: [
    { id: 'sr1', kind: 'service_request', recordNo: 'SR-000001', title: 'Pothole TEST Elm',
      subtitle: '311 · pothole · Elm TEST', rawStatus: 'assigned', stamp: 'In review',
      date: '2026-12-24T12:00:00.000Z', overdue: false, flag: null,
      detail: 'medium priority · assigned to Roads TEST · practice copy, not filed with city/county 311' },
    { id: 'p1', kind: 'permit', recordNo: 'PMT-2026-000001', title: 'Fence TEST side yard',
      subtitle: 'Permit · fence', rawStatus: 'applied', stamp: 'Waiting on you',
      date: '2026-12-24T11:00:00.000Z', overdue: false, flag: null,
      detail: 'Fee $25.00 · fee not recorded · practice copy, not a real permit' },
  ],
  queue: { received: 0, inReview: 1, waiting: 1, closed: 0, closedThisWeek: 0, total: 2 },
  counts: { register: 2, serviceRequests: 1, permits: 1, foia: 0, inspections: 0, fines: 0,
    meetings: 0, documents: 0, departments: 1, assets: 0, advocacy: 0, notifications: 0, unreadNotifications: 0 },
  books: { foia: 0, advocacy: 0, requests311: 1, permits: 1, caseFiles: 2, documents: 0 },
  departments: [{ id: 'd1', name: 'Roads TEST', shortCode: 'RD', head: '' }],
  routingRules: [], serviceRequests: [], permits: [], inspections: [], assets: [], fines: [],
  payments: [], meetings: [], advocacy: [], documents: [], notifications: [], foia: [],
  registration: null,
};

beforeEach(() => {
  lensRun.mockReset();
  lensRun.mockImplementation(async (spec: any) => {
    const action = spec?.action;
    if (action === 'vault-board') return { data: { ok: true, result: BOARD } };
    return { data: { ok: true, result: { note: 'Logged — practice copy.', board: BOARD } } };
  });
});

const fill = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const sent = (action: string) => lensRun.mock.calls.map((c: any[]) => c[0]).filter((s: any) => s?.action === action);
const press = (name: string) => fireEvent.click(screen.getAllByRole('button', { name }).at(-1)!);
async function openRoom(name: string) {
  render(<TownClerkVault />);
  fireEvent.click(await screen.findByRole('button', { name }));
}
async function expectSent(action: string, ...values: unknown[]) {
  await waitFor(() => expect(sent(action)).toHaveLength(1));
  const input = JSON.stringify(sent(action)[0].input);
  for (const v of values) expect(input).toContain(JSON.stringify(v).replace(/^"|"$/g, ''));
}

describe('town clerk vault rooms send what the forms hold', () => {
  it('Oversight: FOIA draft, budget, weather alerts and an asset', async () => {
    await openRoom('Oversight');
    fill('FOIA agency', 'Town Clerk');
    fill('FOIA subject', 'Snow plow logs');
    fill('FOIA body', 'Plow routes for December.');
    press('Save FOIA draft');
    await expectSent('foia-create', 'Town Clerk', 'Snow plow logs');

    fill('Budget fiscal year', '2026');
    press('Load federal spending');
    await expectSent('budget-breakdown', 2026);

    fill('Alert latitude', '41.7');
    fill('Alert longitude', '-73.93');
    press('Load NWS alerts');
    await expectSent('alerts-current', 41.7, -73.93);

    fill('Asset label', 'Hydrant 12');
    fill('Asset latitude', '41.70');
    fill('Asset longitude', '-73.92');
    press('Log asset');
    await expectSent('assets-add', 'Hydrant 12');
  });

  it('Congress: representatives, bills, an advocacy record, a meeting and elections', async () => {
    await openRoom('Congress');
    fill('Address or ZIP', '12601');
    press('Find representatives');
    await expectSent('representatives-find', '12601');

    fill('Bill topic', 'housing');
    press('Load recent bills');
    await expectSent('bills-list', 'housing');

    fill('Advocacy bill id', 'HR 100');
    fill('Advocacy bill title', 'Housing Act');
    fill('Advocacy message', 'Please support it.');
    press('Record advocacy action');
    await expectSent('advocacy-record', 'HR 100');

    fill('Meeting title', 'Council session');
    fill('Meeting body', 'Common Council');
    fill('Meeting date and time', '2027-01-12T19:00');
    press('Log meeting');
    await expectSent('meetings-schedule', 'Council session');

    fill('Election state code', 'NY');
    press('Load elections');
    await expectSent('elections-upcoming', 'NY');
  });

  it('311/Permits: a department, a routing rule, a practice permit and a practice fine', async () => {
    await openRoom('311/Permits');
    fill('Department name', 'Parks');
    fill('Department short code', 'PK');
    press('Add department');
    await expectSent('departments-add', 'Parks', 'PK');

    fill('Routing category', 'graffiti');
    fill('Routing department', 'd1');
    press('Set routing rule');
    await expectSent('routing-rules-set', 'graffiti', 'd1');

    fill('Permit applicant name', 'Dana');
    fill('Permit applicant email', 'dana@example.com');
    fill('Permit description', 'Back fence');
    fill('Permit site address', '1 Elm St');
    press('Apply for practice permit');
    await expectSent('permits-apply', 'Dana', 'Back fence');

    fill('Fine payer name', 'Lee');
    fill('Fine reason', 'Parking');
    fill('Fine amount', '35');
    press('Log practice fine');
    await expectSent('fines-create', 'Lee', 35);
  });

  it('Open Data: search datasets', async () => {
    await openRoom('Open Data');
    fill('Dataset search query', 'street trees');
    press('Search datasets');
    await expectSent('open-data-search', 'street trees');
  });

  it('Oversight: a notification subscription is recorded', async () => {
    await openRoom('Oversight');
    fill('Subscription subject id', 'SR-000001');
    fill('Subscription contact', 'me@example.com');
    press('Record subscription');
    await expectSent('notifications-subscribe', 'SR-000001');
  });

  it('Congress: polling place lookup and a practice voter record', async () => {
    await openRoom('Congress');
    fill('Polling address', '1 Main St Poughkeepsie NY');
    press('Find polling place');
    await expectSent('polling-place-lookup', '1 Main St Poughkeepsie NY');

    fill('Voter full name', 'Sample Practice');
    fill('Voter residential address', '1 Main St');
    fill('Voter date of birth', '2000-01-01');
    fill('Voter state code', 'NY');
    fireEvent.submit(screen.getByLabelText('Voter full name').closest('form')!);
    await waitFor(() => expect(sent('voter-registration-submit')).toHaveLength(1));
  });

  it('Open Data: publish a practice document and export the vault', async () => {
    await openRoom('Open Data');
    fill('Document title', 'Snow policy');
    fill('Document body', 'Plows run after 2 inches.');
    press('Publish practice document');
    await expectSent('documents-publish', 'Snow policy');

    press('Export vault JSON');
    await waitFor(() => expect(sent('vault-export')).toHaveLength(1));
  });

  it('311/Permits: a practice permit can have its fee recorded offline, be approved, denied with a reason, and cancel asks first', async () => {
    const permit = { id: 'p1', recordNumber: 'PMT-2026-000001', description: 'Fence TEST side yard', kind: 'fence',
      status: 'applied', feeUsd: 25, paid: false };
    BOARD.permits = [permit] as any;
    try {
      await openRoom('311/Permits');
      fireEvent.click(screen.getByRole('button', { name: 'Record offline fee PMT-2026-000001' }));
      await waitFor(() => expect(sent('permits-pay-fee')).toHaveLength(1));
      expect(sent('permits-pay-fee')[0].input).toEqual({ id: 'p1', method: 'offline' });

      fireEvent.click(screen.getByRole('button', { name: 'Approve PMT-2026-000001' }));
      await waitFor(() => expect(sent('permits-approve')).toHaveLength(1));

      fill('Permit denial reason', 'Too close to the line');
      fireEvent.click(screen.getByRole('button', { name: 'Deny PMT-2026-000001' }));
      await waitFor(() => expect(sent('permits-deny')).toHaveLength(1));
      expect(sent('permits-deny')[0].input).toEqual({ id: 'p1', reason: 'Too close to the line' });

      fireEvent.click(screen.getByRole('button', { name: 'Cancel PMT-2026-000001' }));
      expect(sent('permits-cancel')).toHaveLength(0);
      fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
      expect(sent('permits-cancel')).toHaveLength(0);
    } finally {
      BOARD.permits = [];
    }
  });
});
