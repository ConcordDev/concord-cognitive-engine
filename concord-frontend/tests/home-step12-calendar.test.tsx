/** Home step 12 (dossier 9, 25): the one calendar shows a bill due 12-20; Kids has no publish. */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import React from 'react';

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (_d: string, name: string) => {
    if (name === 'calendar-event-list') return { data: { ok: true, result: { events: [] } } };
    if (name === 'calendar-upcoming-reminders') return { data: { ok: true, result: { reminders: [] } } };
    if (name === 'child-list') return { data: { ok: true, result: { children: [{ id: 'k1', name: 'TEST Kid', birthDate: '2025-06-01', sex: '', ageDisplay: '18 mo', vaccinesReceived: [] }] } } };
    return { data: { ok: true, result: {} } };
  }),
}));
import { FamilyCalendar } from '@/components/household/FamilyCalendar';
import { ParentingSection } from '@/components/parenting/ParentingSection';

describe('one calendar', () => {
  it('shows an unpaid bill, a house job and a vet visit on their dates', async () => {
    const d = new Date();
    const key = (day: number) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    render(<FamilyCalendar overlay={[
      { id: 'b', date: key(20), label: 'Rent due', kind: 'bill' },
      { id: 'j', date: key(21), label: 'Service furnace', kind: 'job' },
      { id: 'p', date: key(22), label: 'Rex: vet', kind: 'pet' },
    ]} />);
    await waitFor(() => expect(screen.getAllByTestId('calendar-overlay')).toHaveLength(3));
    expect(screen.getByText('Rent due')).toBeInTheDocument();
  });
});

describe('Kids', () => {
  it('has no publish and the sex choice starts unset', async () => {
    render(<ParentingSection />);
    await waitFor(() => expect(screen.getByLabelText('Boy or girl, for growth percentiles')).toBeInTheDocument());
    expect((screen.getByLabelText('Boy or girl, for growth percentiles') as HTMLSelectElement).value).toBe('');
    expect(screen.queryByText(/publish/i)).toBeNull();
  });
});
