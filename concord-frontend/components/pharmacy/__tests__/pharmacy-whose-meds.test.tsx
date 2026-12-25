/**
 * My Meds says whose each medicine is. A dependent's medicines (added for them
 * in Healthcare) used to read as the account holder's own, with their doses
 * and adherence counted as the holder's.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, fireEvent, screen, waitFor, within } from '@testing-library/react';
import React from 'react';

const MEDS = [
  { id: 'm1', name: 'lisinopril', strength: '10 mg', form: 'tablet', quantity: 30, refillsRemaining: 2, archived: false, personId: null, hasSchedule: true },
  { id: 'm2', name: 'amoxicillin', strength: '250 mg', form: 'liquid', quantity: 1, refillsRemaining: 0, archived: false, personId: 'p_kid', hasSchedule: true },
];
const lensRunMock = vi.fn(async (domain: string, action: string) => {
  if (domain === 'healthcare' && action === 'people-list') {
    return { data: { ok: true, result: { people: [{ id: 'p_self', kind: 'self', displayName: 'Dizzy' }, { id: 'p_kid', kind: 'dependent', displayName: 'Sam' }] } } };
  }
  if (action === 'med-list') return { data: { ok: true, result: { medications: MEDS, count: 2 } } };
  if (action === 'today-doses') return { data: { ok: true, result: { doses: [
    { medId: 'm1', medName: 'lisinopril', personId: null, time: '08:00', doseAmount: '1 tablet', status: 'pending' },
    { medId: 'm2', medName: 'amoxicillin', personId: 'p_kid', time: '09:00', doseAmount: '5 ml', status: 'pending' },
  ] } } };
  if (action === 'adherence-report') return { data: { ok: true, result: { overall: 75, perMed: [
    { medId: 'm1', name: 'lisinopril', personId: null, pct: 100 }, { medId: 'm2', name: 'amoxicillin', personId: 'p_kid', pct: 50 },
  ] } } };
  return { data: { ok: true, result: {} } };
});

vi.mock('@/lib/api/client', () => ({
  api: { get: vi.fn(() => Promise.resolve({ data: null })) },
  lensRun: (...args: unknown[]) => lensRunMock(...(args as [string, string])),
  isForbidden: () => false,
}));
vi.mock('@/components/ui', () => ({ ErrorState: () => null }));

import { RxMedicationsPanel } from '../RxMedicationsPanel';

describe('My Meds — whose medicine', () => {
  it('labels each medicine and dose with its person, and filters by person', async () => {
    render(<RxMedicationsPanel onChange={() => {}} />);
    const labels = await screen.findAllByTestId('rx-whose');
    expect(labels.map((l) => l.textContent)).toEqual(['For You', 'For Sam']);
    expect(screen.getByText(/09:00 · 5 ml · for Sam/)).toBeInTheDocument();
    expect(screen.getByText(/75% adherence \(30d\)/)).toBeInTheDocument();

    fireEvent.click(within(screen.getByRole('group', { name: 'Whose medicines' })).getByRole('button', { name: 'You' }));
    await waitFor(() => expect(screen.queryByText('amoxicillin')).toBeNull());
    expect(screen.getByText(/100% adherence \(30d\) for You/)).toBeInTheDocument();
    expect(screen.queryByText(/09:00/)).toBeNull();

    fireEvent.click(within(screen.getByRole('group', { name: 'Whose medicines' })).getByRole('button', { name: 'Sam' }));
    await waitFor(() => expect(screen.queryByText(/08:00/)).toBeNull());
    expect(screen.getByText(/50% adherence \(30d\) for Sam/)).toBeInTheDocument();
  });
});
