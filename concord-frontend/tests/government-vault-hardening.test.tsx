/// <reference types="@testing-library/jest-dom/vitest" />
// Government vault UI hardening: no prefilled coordinates/state,
// strict numeric parsing (empty/abc never coerces to 0/NaN).
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
import { TownClerkVault } from '@/components/government/TownClerkVault';

const BOARD = {
  viewer: { signedIn: true }, register: [],
  queue: { received: 0, inReview: 0, waiting: 0, closed: 0, closedThisWeek: 0, total: 0 },
  counts: {}, books: {}, departments: [], routingRules: [], serviceRequests: [],
  permits: [], inspections: [], assets: [], fines: [], payments: [], meetings: [],
  advocacy: [], documents: [], notifications: [], foia: [], registration: null,
};
beforeEach(() => {
  lensRun.mockReset();
  lensRun.mockImplementation(async (spec: any) => {
    if (spec?.action === 'vault-board') return { data: { ok: true, result: BOARD } };
    return { data: { ok: true, result: { note: 'Logged — practice copy.', board: BOARD } } };
  });
});

describe('government vault UI hardening', () => {
  it('shows one Prepare my 311 request button, not two', async () => {
    render(<TownClerkVault />);
    await screen.findAllByRole('button', { name: /Prepare my 311 request/ });
    expect(screen.getAllByRole('button', { name: /Prepare my 311 request/ })).toHaveLength(1);
  });

  it('alert coords and voter/election state start empty, not invented', async () => {
    render(<TownClerkVault />);
    fireEvent.click(await screen.findByRole('button', { name: 'Oversight' }));
    expect((screen.getByLabelText('Alert latitude') as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText('Alert longitude') as HTMLInputElement).value).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'Congress' }));
    expect((screen.getByLabelText('Election state code') as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText('Voter state code') as HTMLInputElement).value).toBe('');
  });

  it('invalid 311 coordinates refuse in UI, no create call with coerced 0', async () => {
    render(<TownClerkVault />);
    fireEvent.click(await screen.findByRole('button', { name: '311/Permits' }));
    fireEvent.change(screen.getByLabelText('311 description'), { target: { value: 'Pothole TEST' } });
    fireEvent.change(screen.getByLabelText('311 latitude'), { target: { value: 'abc' } });
    fireEvent.change(screen.getByLabelText('311 longitude'), { target: { value: '-73.93' } });
    fireEvent.click(screen.getByRole('button', { name: 'Prepare my 311 request' }));
    expect(await screen.findByText(/latitude and longitude must be numbers/i)).toBeTruthy();
    const calls = lensRun.mock.calls.map((c: any[]) => c[0]?.action);
    expect(calls).not.toContain('service-requests-create');
  });

  it('invalid fine amount refuses in UI, no create call', async () => {
    render(<TownClerkVault />);
    fireEvent.click(await screen.findByRole('button', { name: '311/Permits' }));
    fireEvent.change(screen.getByLabelText('Fine payer name'), { target: { value: 'Ana TEST' } });
    fireEvent.change(screen.getByLabelText('Fine reason'), { target: { value: 'Parking TEST' } });
    fireEvent.change(screen.getByLabelText('Fine amount'), { target: { value: '40abc' } });
    fireEvent.click(screen.getByRole('button', { name: 'Log practice fine' }));
    expect(await screen.findByText(/fine amount must be a number/i)).toBeTruthy();
    const calls = lensRun.mock.calls.map((c: any[]) => c[0]?.action);
    expect(calls).not.toContain('fines-create');
  });
});
