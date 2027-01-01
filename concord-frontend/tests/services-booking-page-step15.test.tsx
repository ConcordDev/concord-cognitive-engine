import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

vi.mock('next/navigation', () => ({ useParams: () => ({ token: 'tok123' }) }));
const lensRun = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ lensRun, api: { get: vi.fn(), post: vi.fn() } }));

import BookingPage from '@/app/book/[token]/page';
import { BookingLinkPanel } from '@/components/services/BookingLinkPanel';

const view = {
  page: { businessName: 'Salt Cut', services: [{ name: 'Cut', duration: 30, price: 40 }] },
  date: '2026-12-19', service: 'Cut', slots: [{ staff: 'Any', time: '09:00', duration: 30 }], firstDate: '2026-12-18', lastDate: '2027-01-17',
};

describe('public booking page', () => {
  beforeEach(() => { vi.restoreAllMocks(); });

  it('books an open time and says nothing is sent', async () => {
    const f = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, result: view }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, result: view }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, result: { booked: { service: 'Cut', date: '2026-12-19', time: '09:00', businessName: 'Salt Cut' }, note: 'Concord does not send confirmations.' } }) });
    vi.stubGlobal('fetch', f);
    render(<BookingPage />);
    fireEvent.click(await screen.findByText('09:00'));
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Pat' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'p@x.io' } });
    fireEvent.click(screen.getByText(/Book 09:00/));
    expect(await screen.findByTestId('booked')).toBeTruthy();
    expect(screen.getByText(/does not send confirmations/)).toBeTruthy();
    const post = f.mock.calls.find((c) => c[1]?.method === 'POST');
    expect(JSON.parse(post![1].body)).toMatchObject({ time: '09:00', service: 'Cut', name: 'Pat', email: 'p@x.io' });
  });

  it('a taken slot says so and reloads the times', async () => {
    const f = vi.fn(async (_u: string, init?: { method?: string }) =>
      init?.method === 'POST'
        ? { ok: false, json: async () => ({ ok: false, error: 'slot_taken' }) }
        : { ok: true, json: async () => ({ ok: true, result: view }) });
    vi.stubGlobal('fetch', f);
    render(<BookingPage />);
    fireEvent.click(await screen.findByText('09:00'));
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Pat' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'p@x.io' } });
    fireEvent.click(screen.getByText(/Book 09:00/));
    expect(await screen.findByText(/just taken/)).toBeTruthy();
  });

  it('a day the owner closed says so, before and after picking a time', async () => {
    const closed = { ...view, slots: [], reason: 'closed_that_day' };
    let shut = false;
    const f = vi.fn(async (_u: string, init?: { method?: string }) => {
      if (init?.method !== 'POST') return { ok: true, json: async () => ({ ok: true, result: shut ? closed : view }) };
      shut = true; // closed while they were typing
      return { ok: false, json: async () => ({ ok: false, error: 'closed_that_day' }) };
    });
    vi.stubGlobal('fetch', f);
    render(<BookingPage />);
    fireEvent.click(await screen.findByText('09:00'));
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Pat' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'p@x.io' } });
    fireEvent.click(screen.getByText(/Book 09:00/));
    expect((await screen.findAllByText(/The business is closed that day/)).length).toBeGreaterThan(0);
    await waitFor(() => expect(screen.queryByText('09:00')).toBeNull());
  });

  it('a revoked link says it is off', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({ ok: false, error: 'link_revoked' }) })));
    render(<BookingPage />);
    expect(await screen.findByText(/turned this booking page off/)).toBeTruthy();
  });
});

describe('owner booking link panel', () => {
  it('makes a link from a service row', async () => {
    lensRun.mockImplementation((_d: string, action: string) =>
      Promise.resolve({ data: { ok: true, result: action === 'booking-link-list' ? { links: [] } : { link: {} } } }));
    render(<BookingLinkPanel />);
    fireEvent.change(screen.getByLabelText('Business name'), { target: { value: 'Salt Cut' } });
    fireEvent.change(screen.getByLabelText('Service 1 name'), { target: { value: 'Cut' } });
    fireEvent.click(screen.getByText('Make booking link'));
    await waitFor(() => expect(lensRun).toHaveBeenCalledWith('services', 'booking-link-create',
      expect.objectContaining({ businessName: 'Salt Cut', services: [{ name: 'Cut', duration: 30, price: 0 }] })));
  });
});
