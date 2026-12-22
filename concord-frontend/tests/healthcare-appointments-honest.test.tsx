import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const calls: Array<{ action: string; input: Record<string, unknown> }> = [];
vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (a: { action: string; input: Record<string, unknown> }) => {
    calls.push({ action: a.action, input: a.input });
    if (a.action === 'appointment-list') return { data: { ok: true, result: { appointments: [] } } };
    if (a.action === 'providers-search') return { data: { ok: true, result: { providers: [{ id: 'n1', name: 'Dr Rao', specialty: 'Primary care', practice: '1 Main St', phone: '555-0100' }] } } };
    return { data: { ok: true, result: { appointment: { id: 'a1' } } } };
  }),
}));

import AppointmentScheduler from '@/components/healthcare/AppointmentScheduler';

describe('Appointments are honest', () => {
  beforeEach(() => { calls.length = 0; });

  it('offers no booking, slots or co-pay, and says it cannot see calendars', async () => {
    const { container } = render(<AppointmentScheduler />);
    await waitFor(() => expect(screen.getByText(/No appointments on your list yet/)).toBeTruthy());
    fireEvent.click(screen.getByText('Find an office'));
    expect(container.textContent).toMatch(/can.t see an office.s calendar/);
    expect(container.textContent).not.toMatch(/co-pay|Appointment booked|Find & Book/i);
  });

  it('shows a call link for an office and never calls booking actions', async () => {
    render(<AppointmentScheduler />);
    fireEvent.click(screen.getByText('Find an office'));
    fireEvent.click(screen.getByText('Search'));
    const link = await screen.findByText(/Call this office/);
    expect(link.closest('a')?.getAttribute('href')).toBe('tel:555-0100');
    expect(calls.some((c) => /book|copay|slots/.test(c.action))).toBe(false);
  });

  it('saves an appointment you already have', async () => {
    render(<AppointmentScheduler />);
    fireEvent.click(await screen.findByText(/Add an appointment I already have/));
    fireEvent.change(screen.getByLabelText('Who or what'), { target: { value: 'Dr Rao' } });
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2027-01-05' } });
    fireEvent.change(screen.getByLabelText('Time'), { target: { value: '09:30' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(calls.some((c) => c.action === 'appointment-add' && c.input.date === '2027-01-05')).toBe(true));
  });
});
