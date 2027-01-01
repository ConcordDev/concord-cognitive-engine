/// <reference types="@testing-library/jest-dom/vitest" />
// Government The Town Clerk's Vault (approved concept, 2026-12-22).
// Rooms once, sandbox banner, register stamps/counts from server board,
// prepare-311 is practice-only, no invented concept data.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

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

describe('government town clerk vault', () => {
  it('rooms once, sandbox banner, register stamps and counts reconcile, no concept inventions', async () => {
    render(<TownClerkVault />);
    await screen.findByText(/Case register/);
    for (const tab of ['Oversight', 'Congress', '311/Permits', 'Case Files', 'Open Data']) {
      expect(screen.getAllByRole('button', { name: tab })).toHaveLength(1);
    }
    expect(screen.getByText(/not an official government site/)).toBeTruthy();
    expect(screen.getByLabelText('Sandbox stamp')).toBeTruthy();
    expect(screen.getByLabelText('Logged practice copy stamp')).toBeTruthy();
    expect(screen.getByText(/of 2 register entries: 0 received · 1 in review · 1 waiting · 0 closed/)).toBeTruthy();
    expect(screen.getByText('SR-000001')).toBeTruthy();
    expect(screen.getAllByText('Waiting on you').length).toBeGreaterThan(0);
    expect(screen.getByText(/Showing 1–2 of 2/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/HR 4821|S 214|318|May 12, 2026|Last synced|1,284/);
  });

  it('prepare 311 is practice-only and calls service-requests-create', async () => {
    render(<TownClerkVault />);
    fireEvent.click(await screen.findByRole('button', { name: /Prepare my 311 request/ }));
    expect(await screen.findByText(/not a filing with your city or county 311/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('311 description'), { target: { value: 'Pothole TEST new' } });
    fireEvent.change(screen.getByLabelText('311 latitude'), { target: { value: '41.70' } });
    fireEvent.change(screen.getByLabelText('311 longitude'), { target: { value: '-73.93' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Prepare my 311 request' }).at(-1)!);
    await screen.findByText(/practice copy/i);
    const calls = lensRun.mock.calls.map((c: any[]) => c[0]?.action);
    expect(calls).toContain('service-requests-create');
    const create = lensRun.mock.calls.find((c: any[]) => c[0]?.action === 'service-requests-create');
    expect(create[0].input.description).toBe('Pothole TEST new');
    expect(create[0].input.lat).toBe(41.7);
  });

  it('oversight FOIA draft says not sent; congress voter record is practice-only', async () => {
    render(<TownClerkVault />);
    fireEvent.click(await screen.findByRole('button', { name: 'Oversight' }));
    expect(await screen.findByText(/FOIA drafts/)).toBeTruthy();
    expect(screen.getByText(/not sent/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Congress' }));
    expect(await screen.findByText(/practice record only/)).toBeTruthy();
    expect(screen.getByText(/do not enter a real date of birth/)).toBeTruthy();
  });
  it('311/Permits holds the card payments panel; deleting a department asks first', async () => {
    render(<TownClerkVault />);
    fireEvent.click(await screen.findByRole('button', { name: '311/Permits' }));
    expect(screen.getByRole('region', { name: 'Card payments' })).toBeTruthy();
    expect(screen.getByText('PaymentsPanel stub')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Delete department Roads TEST' }));
    expect(screen.getByRole('alertdialog', { name: 'Delete department Roads TEST?' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(lensRun.mock.calls.some((c: any[]) => c[0]?.action === 'departments-delete')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Delete department Roads TEST' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(lensRun.mock.calls.some((c: any[]) => c[0]?.action === 'departments-delete' && c[0]?.input?.id === 'd1')).toBe(true);
  });
});
