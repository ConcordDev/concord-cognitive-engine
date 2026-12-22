/// <reference types="@testing-library/jest-dom/vitest" />
// FIX-services-002: a Desk client with no booking profile shows in the Booking suite client list,
// and one click brings it across by the same normalised name.
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const lensRunImpl = vi.fn(async (_d: string, action: string) => {
  if (action === 'bookingGridList') return { data: { ok: true, result: { bookings: [], staffLanes: [], utilization: {} }, error: null } };
  if (action === 'clientProfileList') return { data: { ok: true, result: { profiles: [] }, error: null } };
  return { data: { ok: true, result: {}, error: null } };
});
vi.mock('@/lib/api/client', () => ({
  lensRun: (...a: unknown[]) => lensRunImpl(...(a as [string, string, unknown])),
  api: { get: vi.fn((url: string) => Promise.resolve({ data: { artifacts: url.includes('type=Client') ? [{ title: 'Mara Quinn', data: { phone: '555-0101', email: 'mara@example.com' } }] : [] } })) },
}));
vi.mock('@/components/viz', () => ({ ChartKit: () => null }));

import { BookingSuite } from '@/components/services/BookingSuite';

describe('one client in both places', () => {
  it('shows a Desk client in the booking suite and adds it with the same name', async () => {
    render(<BookingSuite />);
    fireEvent.click(await screen.findByText('Client Profiles'));
    expect(await screen.findByText('Mara Quinn')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Add to bookings'));
    await vi.waitFor(() => expect(lensRunImpl).toHaveBeenCalledWith('services', 'clientProfileUpsert', { client: 'Mara Quinn', phone: '555-0101', email: 'mara@example.com' }));
  });
});
