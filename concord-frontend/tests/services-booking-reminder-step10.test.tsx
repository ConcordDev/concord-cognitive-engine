/// <reference types="@testing-library/jest-dom/vitest" />
// Dossier step 10: a reminder made from a booking shows the text to copy and says plainly that
// Concord does not send it. The POS Payments tab is gone (step 3).

import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const EARLY = { id: 'bk_early', client: 'Dawn Patrol', service: 'Early Trim', staff: 'Ana', date: '2026-06-28', time: '06:30', duration: 45, price: 40, status: 'booked', source: 'self-booking' };
const lensRunImpl = vi.fn(async (_domain: string, action: string) => {
  if (action === 'bookingGridList') return { data: { ok: true, result: { bookings: [EARLY], staffLanes: ['Ana'], utilization: {} }, error: null } };
  if (action === 'reminderFromBooking') return { data: { ok: true, result: { reminder: { id: 'rm1' }, copyText: 'Hi Dawn Patrol, a reminder of your Early Trim with Ana on 2026-06-28 at 06:30.', note: 'Concord does not send reminders. Copy this text and send it to your client yourself.' }, error: null } };
  return { data: { ok: true, result: {}, error: null } };
});
vi.mock('@/lib/api/client', () => ({
  lensRun: (...a: unknown[]) => lensRunImpl(...(a as [string, string, unknown])),
  api: { get: vi.fn(() => Promise.resolve({ data: { artifacts: [] } })) },
}));
vi.mock('@/components/viz', () => ({ ChartKit: () => null }));

import { BookingSuite } from '@/components/services/BookingSuite';

describe('bookings honesty', () => {
  it('makes a reminder from a booking and says Concord does not send it', async () => {
    render(<BookingSuite />);
    fireEvent.click(await screen.findByText('Reminder'));
    const note = await screen.findByTestId('booking-reminder-note');
    expect(note).toHaveTextContent(/does not send reminders/);
    expect(note).toHaveTextContent(/Early Trim with Ana on 2026-06-28 at 06:30/);
    expect(lensRunImpl).toHaveBeenCalledWith('services', 'reminderFromBooking', { bookingId: 'bk_early' });
  });

  it('has no POS Payments tab', async () => {
    render(<BookingSuite />);
    await screen.findByText('Booking Grid');
    expect(screen.queryByText('POS Payments')).toBeNull();
  });
});
