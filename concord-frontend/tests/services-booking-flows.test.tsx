import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const lensRun = vi.fn();
const get = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a), api: { get: (...a: unknown[]) => get(...a) } }));
vi.mock('@/components/viz', () => ({ ChartKit: ({ data }: { data: unknown }) => <pre>{JSON.stringify(data)}</pre> }));

import { BookingSuite } from '@/components/services/BookingSuite';
import { BookingLinkPanel } from '@/components/services/BookingLinkPanel';

const ok = (result: unknown) => ({ data: { ok: true, error: null, result } });
const refuse = (error: string) => ({ data: { ok: false, error, result: null } });
let replies: Record<string, unknown>;
const sent = (action: string) => lensRun.mock.calls.filter((c) => c[1] === action).map((c) => c[2]);
const type = (el: Element, value: string) => fireEvent.change(el, { target: { value } });
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const openTool = (name: string) => { render(<BookingSuite />); click(name); };

beforeEach(() => {
  lensRun.mockReset(); get.mockReset(); replies = {};
  get.mockResolvedValue({ data: { artifacts: [] } });
  replies.bookingGridList = ok({ bookings: [], staffLanes: [], utilization: {} });
  replies['booking-link-list'] = ok({ links: [] });
  replies.reminderList = ok({ reminders: [], counts: {} });
  replies.shiftList = ok({ shifts: [], hoursByStaff: {} });
  replies.clientProfileList = ok({ profiles: [] });
  replies.waitlistList = ok({ waitlist: [], counts: {} });
  lensRun.mockImplementation(async (_d: string, action: string) => replies[action] ?? ok({}));
});

describe('booking grid', () => {
  it('needs a client and staff, shows a clash, and moves a booking half an hour', async () => {
    replies.bookingGridList = ok({ bookings: [{ id: 'b1', client: 'Ana', service: 'Cut', staff: 'Jo', date: '2026-12-22', time: '10:00', duration: 30, price: 40, status: 'booked', source: 'suite' }], staffLanes: ['Jo'], utilization: { Jo: 30 } });
    replies.bookingGridCreate = refuse('Jo is already booked at 10:00');
    render(<BookingSuite />);
    await screen.findByText('Ana');
    click('Book slot');
    expect(screen.getByText('client and staff are required')).toBeInTheDocument();
    type(screen.getByPlaceholderText('Client'), 'Ben');
    type(screen.getByPlaceholderText('Staff'), 'Jo');
    click('Book slot');
    expect(await screen.findByText('Jo is already booked at 10:00')).toBeInTheDocument();
    fireEvent.click(screen.getByTitle('Move +30m'));
    await waitFor(() => expect(sent('bookingGridMove')).toEqual([expect.objectContaining({ id: 'b1', time: '10:30', staff: 'Jo' })]));
    fireEvent.click(await screen.findByTitle('Cancel'));
    await waitFor(() => expect(sent('bookingGridCancel')).toEqual([{ id: 'b1' }]));
  });
});

describe('self-booking', () => {
  it('confirms the slot that was picked, under a name', async () => {
    replies.selfBookSlots = ok({ slots: [{ staff: 'Jo', date: '2026-12-23', time: '09:00', duration: 45 }] });
    replies.selfBookConfirm = ok({ confirmation: 'BK-7' });
    openTool('Self-Booking');
    type(screen.getByPlaceholderText('Staff (optional, comma-sep)'), 'Jo, , Max');
    click('Search slots');
    fireEvent.click(await screen.findByRole('button', { name: '09:00 · Jo' }));
    expect(sent('selfBookSlots')[0]).toMatchObject({ staff: ['Jo', 'Max'], duration: 60 });
    click('Confirm booking');
    expect(screen.getByText('your name is required')).toBeInTheDocument();
    type(screen.getByPlaceholderText('Your name'), 'Ana');
    click('Confirm booking');
    expect(await screen.findByText(/Confirmed — BK-7/)).toBeInTheDocument();
    expect(sent('selfBookConfirm')[0]).toMatchObject({ date: '2026-12-23', time: '09:00', duration: 45, staff: 'Jo', client: 'Ana' });
  });
});

describe('public booking link', () => {
  const link = { id: 'l1', token: 'tok', businessName: 'Salon', open: '09:00', close: '17:00', services: [{ name: 'Cut', duration: 30, price: 40 }], revokedAt: null, bookedCount: 2 };
  it('makes a link from the named rows only, and shows the address when copying fails', async () => {
    replies['booking-link-list'] = ok({ links: [link] });
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } });
    render(<BookingLinkPanel />);
    fireEvent.click(await screen.findByRole('button', { name: 'Copy link' }));
    expect(await screen.findByText(`Copy failed. The link is ${window.location.origin}/book/tok`)).toBeInTheDocument();
    type(screen.getByLabelText('Business name'), 'Salon');
    type(screen.getByLabelText('Service 1 name'), 'Cut');
    type(screen.getByLabelText('Service 1 price'), '40');
    click('Add a service');
    click('Make booking link');
    await waitFor(() => expect(sent('booking-link-create')).toEqual([{ businessName: 'Salon', services: [{ name: 'Cut', duration: 30, price: 40 }], open: '09:00', close: '17:00' }]));
    replies['booking-link-revoke'] = refuse('try again');
    click('Turn off');
    expect(await screen.findByText('try again')).toBeInTheDocument();
  });
  it('sends the chat agent page, and says for each link whether the owner gets alerts', async () => {
    replies['booking-link-list'] = ok({ links: [
      { ...link, alerts: 'on' }, { ...link, id: 'l2', alerts: 'not_linked' }, { ...link, id: 'l3', alerts: 'no_owner' }, { ...link, id: 'l4', alerts: 'on', revokedAt: '2026-12-31' }, { ...link, id: 'l5' },
    ] });
    render(<BookingLinkPanel />);
    expect(await screen.findAllByText('Telegram alerts on')).toHaveLength(1);
    expect(screen.getByText(/set this link as the chat agent's booking page/)).toBeInTheDocument();
    expect(screen.getByText(/the owner has not connected Telegram/)).toBeInTheDocument();
    type(screen.getByLabelText('Business name'), 'Salon');
    type(screen.getByLabelText('Service 1 name'), 'Cut');
    type(screen.getByLabelText('Chat agent page'), ' https://concord-os.org/ask/salon ');
    click('Make booking link');
    await waitFor(() => expect(sent('booking-link-create')).toEqual([expect.objectContaining({ shop: 'https://concord-os.org/ask/salon' })]));
  });
});

describe('reminders', () => {
  it('says Concord queues but does not send', async () => {
    replies.reminderList = ok({ reminders: [{ id: 'r1', client: 'Ana', channel: 'sms', target: '', sendAt: '2026-12-22T09:00', body: 'See you', status: 'failed' }], counts: { failed: 1 } });
    replies.reminderDispatch = ok({ queued: 2, failed: 1 });
    openTool('Reminders');
    expect(await screen.findByText('no contact on file')).toBeInTheDocument();
    click('Dispatch due now');
    expect(await screen.findByText(/2 due reminder\(s\) queued to send, 1 failed.*no SMS\/email gateway/)).toBeInTheDocument();
    click('Schedule');
    expect(screen.getByText('client required')).toBeInTheDocument();
    type(screen.getByPlaceholderText('Client'), 'Ana');
    type(screen.getByPlaceholderText('Phone'), '555');
    click('Schedule');
    await waitFor(() => expect(sent('reminderSchedule')).toEqual([expect.objectContaining({ client: 'Ana', channel: 'sms', target: '555' })]));
    click('Delete reminder');
    await waitFor(() => expect(sent('reminderDelete')).toEqual([{ id: 'r1' }]));
  });
});

describe('staff shifts', () => {
  it('adds a shift, changes its status and checks availability', async () => {
    replies.shiftList = ok({ shifts: [{ id: 'h1', staff: 'Jo', date: '2026-12-22', start: '09:00', end: '17:00', role: '', status: 'scheduled', hours: 8 }], hoursByStaff: { Jo: 8 } });
    replies.staffAvailability = ok({ staff: 'Jo', freeSlots: [], available: false });
    openTool('Staff Shifts');
    type(await screen.findByDisplayValue('scheduled'), 'vacation');
    await waitFor(() => expect(sent('shiftUpdate')).toEqual([{ id: 'h1', status: 'vacation' }]));
    click('Add shift');
    expect(screen.getByText('staff name required')).toBeInTheDocument();
    type(screen.getByPlaceholderText('Staff name'), 'Jo');
    click('Check');
    expect(await screen.findByText('Jo is unavailable that day.')).toBeInTheDocument();
  });
});

describe('client profiles', () => {
  it('opens a history and adds a Desk-only client to bookings', async () => {
    replies.clientProfileList = ok({ profiles: [{ clientKey: 'ana', name: 'Ana', allergies: 'Latex' }] });
    get.mockResolvedValue({ data: { artifacts: [{ title: 'Ben', data: { phone: '555' } }, { title: 'Ana' }] } });
    replies.clientHistory = ok({ profile: { clientKey: 'ana', name: 'Ana' }, visits: 3, totalSpend: 120, noShows: 0, favoriteService: 'Cut', lastVisit: null, bookings: [], rebookSuggestion: 'Due for a cut' });
    openTool('Client Profiles');
    fireEvent.click(await screen.findByText('Latex'));
    expect(await screen.findByText('Due for a cut')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Add to bookings' })).toHaveLength(1);
    click('Add to bookings');
    await waitFor(() => expect(sent('clientProfileUpsert')).toEqual([{ client: 'Ben', phone: '555', email: '' }]));
    click('Delete profile Ana');
    await waitFor(() => expect(screen.queryByText('Due for a cut')).not.toBeInTheDocument());
  });
});

describe('recurring and waitlist', () => {
  it('reports skipped dates, cancels the series, and books a waitlist entry only into a chosen slot', async () => {
    replies.recurringSeries = ok({ seriesId: 'ser1', createdCount: 3, skipped: [{ date: '2026-12-29', reason: 'conflict' }] });
    replies.recurringSeriesCancel = ok({ cancelled: 3 });
    replies.waitlistList = ok({ waitlist: [{ id: 'w1', client: 'Cy', service: null, staff: null, preferredDate: null, priority: 'high', status: 'waiting' }], counts: { waiting: 1 } });
    openTool('Recurring + Waitlist');
    await screen.findByText('Cy');
    click('Create series');
    expect(screen.getByText('client required')).toBeInTheDocument();
    type(screen.getAllByPlaceholderText('Client')[0], 'Ana');
    click('Create series');
    expect(await screen.findByText(/Created 3 bookings.*skipped 1/)).toBeInTheDocument();
    click('Cancel this series');
    expect(await screen.findByText(/3 upcoming booking\(s\) cancelled/)).toBeInTheDocument();
    click('Promote');
    click('Book this slot');
    expect(screen.getByText(/Pick the real date and time/)).toBeInTheDocument();
    expect(sent('waitlistPromote')).toEqual([]);
    click('Delete');
    await waitFor(() => expect(sent('waitlistRemove')).toEqual([{ id: 'w1' }]));
  });
});
