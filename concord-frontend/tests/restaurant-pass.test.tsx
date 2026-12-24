import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const lensRun = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ lensRun }));

import ThePass from '@/components/restaurant/ThePass';

const today = (() => {
  const d = new Date(); const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
})();

const board = {
  date: today,
  settings: { name: 'TEST Bistro', currency: 'USD', targetFoodCostPct: 30, hours: 'Tue–Sat 17:00–22:00', address: '', cuisine: 'Test', published: true, weekSales: null, weekSalesBasis: '' },
  dishes: [{
    id: 'd1', name: 'TEST Salmon', kind: 'food', section: 'Mains', price: 24, plateCost: 6.58,
    foodCostPct: 27.42, costStatus: 'on-target', targetFoodCostPct: 30, suggestedPrice: 21.93,
    allergenStatus: 'declared', allergens: ['fish', 'milk'],
    allergenNote: 'Declared by the operator: fish, milk. Cross-contact is not guaranteed — ask the kitchen.',
    lines: [{ name: 'Salmon', qty: 6, unit: 'oz', costPerUnit: 0.875, yieldPct: 85, lineCost: 6.18 }],
    unknownCostLines: [], quadrant: null, quadrantBasis: 'Menu engineering needs at least 4 dishes with recorded sales counts and margins.',
    nutrition: null, salesCount: null,
  }],
  tables: [{ id: 't1', label: 'T1', seats: 4, section: 'Main', status: 'free', bookingId: null }],
  bookings: [{ id: 'b1', guest: 'TEST Guest', partySize: 2, date: today, time: '19:00', tableId: 't1', status: 'requested', source: 'guest-request', notes: '', calendar: null }],
  allBookings: [],
  waitlist: [], suppliers: [], stock: [], purchaseOrders: [], prepLists: [], shifts: [],
  reviews: [], temps: [],
  tonight: { covers: 0, requestedCovers: 2, tablesTotal: 1, tablesOccupied: 0, tablesFree: 1, seatsTotal: 4, ticketsNeedYou: 1, basis: 'Covers count accepted and seated bookings for this date only; requested covers are shown separately.' },
  tickets: [{ id: 't_b1', kind: 'booking', refId: 'b1', title: 'TEST Guest · 2 · 19:00', detail: 'Booking requested — not accepted yet', needsYou: true }],
  spiked: [], audit: [],
  reviewsSummary: { count: 0, average: null, legacyUnverifiedCount: 0, basis: 'Own-page reviews from verified visits (completed bookings) only. No imported ratings.' },
  schedule: { shifts: 0, hours: 0, labourCostKnown: 0, shiftsWithoutRate: 0, labourPct: null, basis: 'Recorded shifts only — not payroll.' },
  waste: { entries: [], totalsByUnit: {}, totalCostImpact: 0, basis: 'Waste quantities are totalled per unit, never mixed.' },
  allergens: ['milk', 'egg', 'fish', 'sesame'],
  note: 'Operator records only. No payments are taken here, bookings are requested until you accept them, and Concord does not contact suppliers or guests.',
};

function mockAll() {
  lensRun.mockImplementation(async (_d: string, name: string) => {
    if (name === 'pass-board') return { data: { ok: true, result: board } };
    return { data: { ok: true, result: { note: 'Saved — recorded.' } } };
  });
}

describe('Restaurant The Pass', () => {
  beforeEach(() => { lensRun.mockReset(); mockAll(); });

  it('rooms once, rail ticket + spike, tonight counts reconcile, no LIVE/payment/Google copy', async () => {
    render(<ThePass />);
    for (const room of ['Pass', 'Menu & Costs', 'Ordering', 'Prep', 'Floor', 'Schedule', 'Page']) {
      expect(await screen.findByRole('button', { name: room })).toBeTruthy();
    }
    expect(await screen.findByText(/Tonight: 0 covers accepted/)).toBeTruthy();
    expect(screen.getByText(/2 more requested, not accepted/)).toBeTruthy();
    expect(screen.getByText(/1 tables \(0 occupied, 1 free\)/)).toBeTruthy();
    expect(screen.getByText('TEST Guest · 2 · 19:00')).toBeTruthy();
    expect(screen.getByText(/Spiked = done and recorded/)).toBeTruthy();
    const text = document.body.textContent || '';
    expect(text).not.toMatch(/\bLIVE\b|Last sync|Google rating|pay now|checkout/i);
    expect(text).toMatch(/No payments are taken here/);
  });

  it('menu room: plate cost traceable, allergens in words, unknown never on-target copy', async () => {
    render(<ThePass />);
    fireEvent.click(await screen.findByRole('button', { name: 'Menu & Costs' }));
    expect(await screen.findByText(/plate 6\.58 USD · price 24\.00 USD · 27\.42% vs 30% target/)).toBeTruthy();
    expect(screen.getByText(/Allergens declared: fish, milk\. Cross-contact is not guaranteed/)).toBeTruthy();
    expect(screen.getByText(/A declaration, not a guarantee/)).toBeTruthy();
  });

  it('floor room: requested is not accepted, accept is the purple action', async () => {
    render(<ThePass />);
    fireEvent.click(await screen.findByRole('button', { name: 'Floor' }));
    expect(await screen.findByText(/Requested — not accepted yet/)).toBeTruthy();
    const accept = screen.getByRole('button', { name: 'Accept TEST Guest' });
    fireEvent.click(accept);
    await waitFor(() => expect(lensRun).toHaveBeenCalledWith('food', 'pass-booking-transition',
      expect.objectContaining({ bookingId: 'b1', to: 'accepted' })));
  });

  it('page room: no rating invented, guest request is a request not a reservation', async () => {
    render(<ThePass />);
    fireEvent.click(await screen.findByRole('button', { name: 'Page' }));
    expect(await screen.findByText(/No verified-visit reviews yet — no rating is shown/)).toBeTruthy();
    expect(screen.getByText(/A request, not a reservation/)).toBeTruthy();
    expect(screen.getByText(/Manifest entry for \/lenses\/restaurant is held/)).toBeTruthy();
  });
});
