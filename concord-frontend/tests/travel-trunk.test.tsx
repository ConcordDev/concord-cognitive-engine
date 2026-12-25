/// <reference types="@testing-library/jest-dom/vitest" />
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import SteamerTrunk from '@/components/travel/SteamerTrunk';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));

const board = {
  today: '2026-12-24',
  settings: { currency: null },
  trips: [{ id: 'trip1', name: 'TEST Lisbon', destination: 'Lisbon', startDate: '2027-05-10', endDate: '2027-05-14', travelers: 2, durationDays: 5 }],
  trip: { id: 'trip1', name: 'TEST Lisbon', destination: 'Lisbon', startDate: '2027-05-10', endDate: '2027-05-14', travelers: 2, durationDays: 5 },
  bookings: [
    { id: 'b1', type: 'flight', provider: 'TEST Air', from: 'JFK', to: 'LIS', date: '2027-05-10', time: '21:30', status: 'confirmed', confirmationCode: 'TEST123', cost: 420, labelPasted: true },
    { id: 'b2', type: 'hotel', provider: 'TEST Hotel', from: null, to: null, date: '2027-05-10', status: 'needs-confirmation', confirmationCode: null, cost: null, labelPasted: false },
  ],
  labels: [
    { id: 'b1', type: 'flight', provider: 'TEST Air', from: 'JFK', to: 'LIS', date: '2027-05-10', time: '21:30', status: 'confirmed', confirmationCode: 'TEST123', cost: 420, labelPasted: true },
  ],
  days: [
    { pin: 1, date: '2027-05-10', items: [{ id: 'd1', title: 'Land and check in', day: '2027-05-10', time: '10:00', location: 'Lisbon' }] },
    { pin: 2, date: '2027-05-11', items: [] },
  ],
  papers: [{ id: 'p1', title: 'Passport', kind: 'passport', numberMasked: '•••4567', expiryDate: '2027-01-01', expiryStatus: 'expiring-soon' }],
  papersMissing: ['Travel insurance papers — not gathered here'],
  pack: { items: [], total: 0, done: 0 },
  packSuggestions: ['Passport', 'Charger and adapter'],
  budget: {
    categories: { flights: 500, hotel: 600 }, planned: 1100, recordedBooked: 420,
    remaining: 680, bookingsWithoutCost: 1, currency: null,
    basis: 'Planned amounts and recorded booking costs are operator records. Concord never sells tickets and shows no fares to buy.',
  },
  companions: [{ id: 'c1', name: 'TEST Partner', role: 'partner' }],
  companionsByRole: { partner: 1 },
  notes: [{ id: 'n1', title: 'Entry', body: 'Checked official guidance.', source: 'Official guidance', sourceDate: '2026-12-24' }],
  calendar: null,
  aggregate: { trips: 1, bookings: 2, needingConfirmation: 1, labelsPasted: 1 },
  note: 'Concord never sells tickets. A label goes on the trunk only when a confirmed booking is saved — a failed save pastes nothing.',
};

describe('Travel Steamer Trunk', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    lensRunMock.mockResolvedValue({ data: { ok: true, result: board } });
  });

  it('pastes only confirmed labels and keeps needs-confirmation unpasted', async () => {
    render(<SteamerTrunk />);
    expect(await screen.findByText(/1 trip · 2 bookings · 1 needing confirmation · 1 labels pasted/)).toBeInTheDocument();
    expect(screen.getByText('JFK → LIS')).toBeInTheDocument();
    expect(screen.getByText(/Confirmation TEST123/)).toBeInTheDocument();
    expect(screen.getByText(/hotel · not pasted/i)).toBeInTheDocument();
    expect(screen.getByText(/Concord never sells tickets/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /buy|book now|purchase/i })).toBeNull();
    expect(screen.getByText(/TEST Partner/)).toBeInTheDocument();
    expect(document.body.textContent).toMatch(/partner:\s*1 — TEST Partner/i);
    expect(screen.queryByText(/Children: 0|Guests: 0/)).toBeNull();
  });

  it('rooms show days pins, masked papers, unadded pack suggestions, budget basis, sourced notes', async () => {
    render(<SteamerTrunk />);
    await screen.findByText('JFK → LIS');

    fireEvent.click(screen.getByRole('button', { name: 'Days' }));
    expect(screen.getByText('Day 1')).toBeInTheDocument();
    expect(screen.getByText(/Land and check in/)).toBeInTheDocument();
    expect(screen.getByText(/pins match the day columns/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Papers' }));
    expect(screen.getByText(/•••4567/)).toBeInTheDocument();
    expect(screen.queryByText(/X1234567/)).toBeNull();
    expect(screen.getByText(/Travel insurance papers/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Pack' }));
    expect(screen.getByText(/0 of 0 packed/)).toBeInTheDocument();
    expect(screen.getByText(/Suggestions — not added until you tap/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Budget' }));
    expect(screen.getByText(/No currency set/)).toBeInTheDocument();
    expect(screen.getByText(/never sells tickets and shows no fares/)).toBeInTheDocument();
    expect(screen.getByText(/1 booking\(s\) have no recorded cost/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Know before you go' }));
    expect(screen.getByText(/Source: Official guidance · checked 2026-12-24/)).toBeInTheDocument();
    expect(screen.getByText(/Unsourced facts are refused/)).toBeInTheDocument();
  });

  it('booking room requires code language for confirmed label and names unsurfaced inbox sync', async () => {
    render(<SteamerTrunk />);
    await screen.findByText('JFK → LIS');
    fireEvent.click(screen.getByRole('button', { name: 'Bookings' }));
    expect(screen.getByText('Paste a confirmation')).toBeInTheDocument();
    expect(screen.getByLabelText('Confirmation code')).toBeInTheDocument();
    expect(screen.getByText(/Inbox sync is not wired here/)).toBeInTheDocument();
    await waitFor(() => expect(lensRunMock).toHaveBeenCalledWith('travel', 'trunk-board', {}));
  });
});
