/// <reference types="@testing-library/jest-dom/vitest" />
// Pin for SV-F1 (Pair 3, Review 5 finding): a booking outside the
// Booking Grid's rendered hours (09:00–18:30 slots) had no rendered
// cell — and the cell held its only cancel control — so it was
// counted by the dashboard yet unreachable for cancellation. The grid
// now lists out-of-grid bookings under the table with their own
// cancel control. Review 5's battery case was a 06:30 booking; this
// pin uses exactly that.
//
// Run: ./node_modules/.bin/vitest run tests/services-booking-outside-grid-sv-f1.test.tsx

import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const EARLY = { id: 'bk_early', client: 'Dawn Patrol', service: 'Early Trim', staff: 'Ana', date: '2026-06-28', time: '06:30', duration: 45, price: 40, status: 'booked', source: 'self-booking' };
const INSIDE = { id: 'bk_in', client: 'Mid Morning', service: 'Cut', staff: 'Ana', date: '2026-06-28', time: '10:00', duration: 60, price: 60, status: 'booked', source: 'self-booking' };
const lensRunImpl = vi.fn(async (_domain: string, action: string) => {
  if (action === 'bookingGridList') return { data: { ok: true, result: { bookings: [EARLY, INSIDE], staffLanes: ['Ana'], utilization: {} }, error: null } };
  return { data: { ok: true, result: {}, error: null } };
});
vi.mock('@/lib/api/client', () => ({
  lensRun: (...a: unknown[]) => lensRunImpl(...(a as [string, string, unknown])),
  api: { get: vi.fn(() => Promise.resolve({ data: { artifacts: [] } })) },
}));
vi.mock('@/components/viz', () => ({ ChartKit: () => null }));
vi.mock('@/components/payment/StripePaymentForm', () => ({ StripePaymentForm: () => null }));

import { BookingSuite } from '@/components/services/BookingSuite';

describe('SV-F1 — out-of-grid bookings stay reachable', () => {
  it('the 06:30 booking lists under the grid with a working cancel control', async () => {
    render(<BookingSuite />);
    expect(await screen.findByText('Outside grid hours')).toBeInTheDocument();
    expect(screen.getByText('Dawn Patrol')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Cancel'));
    await vi.waitFor(() => {
      const call = lensRunImpl.mock.calls.find(c => c[1] === 'bookingGridCancel');
      expect(call).toBeTruthy();
      expect((call![2] as { id: string }).id).toBe('bk_early');
    });
  });
});
