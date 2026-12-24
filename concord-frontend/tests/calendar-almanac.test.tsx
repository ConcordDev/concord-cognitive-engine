/**
 * Calendar Almanac (2026-12-18): honest words, week header, Enter-to-
 * create, Escape-closes-detail with focus return, and the public
 * booking page rendering slots in the guest's zone.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent, waitFor, act } from '@testing-library/react';
import { render } from './render-with-queries';
import React from 'react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  api: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/store/ui', () => ({
  useUIStore: Object.assign(() => {}, { getState: () => ({ addToast: () => {} }) }),
}));
vi.mock('@/components/calendar/CalendarKeepMenu', () => ({ CalendarKeepMenu: () => null }));
vi.mock('@/components/calendar/CalendarEventSearch', () => ({ CalendarEventSearch: () => null }));
vi.mock('next/navigation', () => ({ useParams: () => ({ token: 'tok_test' }) }));

import { weekRangeLabel, savedToSentence, deliveryLabel, slotLabelInZone } from '@/components/calendar/almanac';
import { eventSavedSentence } from '@/components/calendar/calendarKeep';
import { EventActionRail } from '@/components/calendar/EventActionRail';
import { CalendarGridWorkbench } from '@/components/calendar/CalendarGridWorkbench';
import PublicBookPage from '@/app/meet/[token]/page';

const CAL = { id: 'cal_1', number: 'CAL-001', name: 'Family', color: '#5E7F4A', visible: true, isDefault: true };
function backendEvent() {
  const start = new Date(Date.now() + 86_400_000);
  start.setHours(10, 0, 0, 0);
  const end = new Date(start.getTime() + 3_600_000);
  return {
    id: 'evt_1', number: 'EV-1', calendarId: 'cal_1', title: 'Soccer practice',
    description: '', location: '', start: start.toISOString(), end: end.toISOString(),
    allDay: false, recurrence: null, reminders: [], attendees: [], conferenceLink: '',
    calendarName: 'Family', calendarColor: '#5E7F4A', accessRole: null,
    createdAt: new Date().toISOString(),
  };
}
function setBackend(events: unknown[] = []) {
  lensRunMock.mockReset();
  lensRunMock.mockImplementation((spec: { action?: string }) => {
    if (spec?.action === 'calendars-list') return Promise.resolve({ data: { ok: true, result: { calendars: [CAL], sharedWithMe: [] } } });
    if (spec?.action === 'events-list') return Promise.resolve({ data: { ok: true, result: { events } } });
    if (spec?.action === 'calendars-create') return Promise.resolve({ data: { ok: true, result: { calendar: { ...CAL, id: 'cal_2', name: 'Work' } } } });
    return Promise.resolve({ data: { ok: true, result: {} } });
  });
}

beforeEach(() => { setBackend(); sessionStorage.clear(); });

describe('almanac wording + formats', () => {
  it('save toast names the calendar, never an evt_ id or Google', () => {
    expect(savedToSentence('TEST Family')).toBe('Saved to TEST Family.');
    const toast = eventSavedSentence('evt_mxrl1t5u_6l3osk', 'TEST Family');
    expect(toast).toBe('Saved to TEST Family.');
    expect(toast).not.toMatch(/evt_|Google/);
  });

  it('week header is a week range', () => {
    expect(weekRangeLabel(new Date(2026, 11, 22))).toBe('Dec 20 – 26, 2026');
    expect(weekRangeLabel(new Date(2026, 11, 30))).toBe('Dec 27, 2026 – Jan 2, 2027');
    expect(weekRangeLabel(new Date(2026, 10, 30))).toBe('Nov 29 – Dec 5, 2026');
  });

  it('delivery labels are plain', () => {
    expect(deliveryLabel('notice')).toMatch(/Notice sent/);
    expect(deliveryLabel('email')).toMatch(/Emailed/);
    expect(deliveryLabel('copy')).toMatch(/Copy the invite link/);
  });

  it('a NY 9 AM slot reads 2:00 PM in London, zone named', () => {
    // 2026-12-22T14:00Z = 9:00 AM EST (owner) = 2:00 PM GMT (guest).
    expect(slotLabelInZone('2026-12-22T14:00:00.000Z', 'Europe/London')).toBe('2:00 PM GMT');
    expect(slotLabelInZone('2026-12-22T14:00:00.000Z', 'America/New_York')).toBe('9:00 AM EST');
  });
});

describe('event action rail plain words', () => {
  it('no DTU/federation/heartbeat/Publish; remind + invite labels plain', () => {
    render(<EventActionRail event={{
      id: 'evt_1', title: 'Dentist', startDate: new Date(), endDate: new Date(Date.now() + 3600000),
      eventType: '', collaborators: ['sam@example.com'],
    }} />);
    const text = document.body.textContent || '';
    expect(text).not.toMatch(/DTU|federation|heartbeat|Publish/i);
    expect(screen.getByRole('button', { name: /Remind me 1 hour before/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Send invites/ })).toBeInTheDocument();
  });
});

describe('workbench keys', () => {
  it('Enter in the add-calendar name field creates the calendar', async () => {
    render(<CalendarGridWorkbench />);
    const calendarsBtn = await screen.findByRole('button', { name: 'Calendars' });
    await act(async () => { fireEvent.click(calendarsBtn); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Add calendar' })); });
    const input = screen.getByLabelText('New calendar name');
    fireEvent.change(input, { target: { value: 'Work' } });
    await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }); });
    await waitFor(() => {
      const create = lensRunMock.mock.calls.find((c) => (c[0] as { action?: string }).action === 'calendars-create');
      expect((create?.[0] as { input: unknown }).input).toMatchObject({ name: 'Work' });
    });
  });

  it('Escape closes the detail and focus returns to the chip', async () => {
    setBackend([backendEvent()]);
    render(<CalendarGridWorkbench />);
    const agendaBtn = await screen.findByRole('button', { name: 'agenda' });
    await act(async () => { fireEvent.click(agendaBtn); });
    const chip = await screen.findByRole('button', { name: /Soccer practice/ });
    await act(async () => { fireEvent.click(chip); });
    expect(await screen.findByRole('dialog', { name: 'Soccer practice' })).toBeInTheDocument();
    // Detail + agenda name the calendar.
    expect(screen.getAllByText(/Family/).length).toBeGreaterThan(0);
    await act(async () => { fireEvent.keyDown(document, { key: 'Escape' }); });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Soccer practice' })).toBeNull());
    expect(document.activeElement).toBe(chip);
  });

  it('week view header shows the week range and a now-line when today is in view', async () => {
    render(<CalendarGridWorkbench />);
    const weekBtn = await screen.findByRole('button', { name: 'week' });
    await act(async () => { fireEvent.click(weekBtn); });
    expect(screen.getByText(weekRangeLabel(new Date()))).toBeInTheDocument();
    expect(screen.getByTestId('now-line')).toBeInTheDocument();
  });

  it('first run offers connect / subscribe / booking page', async () => {
    render(<CalendarGridWorkbench />);
    expect(await screen.findByRole('button', { name: 'Connect Google Calendar' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Subscribe to another calendar' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Make a booking page' })).toBeInTheDocument();
    expect(screen.getByText(/no text-message reminders/)).toBeInTheDocument();
  });
});

describe('public booking page', () => {
  it('renders free slots in the guest zone with the host zone noted, signed out', async () => {
    const guestTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const slotStart = new Date(Date.now() + 86_400_000);
    slotStart.setUTCHours(14, 0, 0, 0);
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        ok: true,
        result: {
          schedule: { title: 'Coaching call', description: '', durationMin: 30, tz: 'America/New_York', questions: ['What should we cover?'] },
          date: '2026-12-22',
          slots: [{ startUtc: slotStart.toISOString(), endUtc: new Date(slotStart.getTime() + 1800000).toISOString(), available: true }],
        },
      }),
    }));
    vi.stubGlobal('fetch', fetchMock);
    render(<PublicBookPage />);
    expect(await screen.findByText('Coaching call')).toBeInTheDocument();
    const label = slotLabelInZone(slotStart.toISOString(), guestTz);
    expect(screen.getByRole('button', { name: label })).toBeInTheDocument();
    expect(screen.getByText(/host keeps America\/New York hours/)).toBeInTheDocument();
    expect(fetchMock.mock.calls[0][0]).toMatch(/^\/api\/calendar\/book\/tok_test\?date=/);
    vi.unstubAllGlobals();
  });

  it('day picker disables days the host does not work (Mon–Fri page offers no Sat/Sun)', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        ok: true,
        result: {
          schedule: { title: 'Coaching call', description: '', durationMin: 30, tz: 'America/New_York', questions: [], weekdays: [1, 2, 3, 4, 5] },
          date: '2026-12-21',
          slots: [],
        },
      }),
    }));
    vi.stubGlobal('fetch', fetchMock);
    render(<PublicBookPage />);
    expect(await screen.findByText('Coaching call')).toBeInTheDocument();
    const weekend = screen.getAllByRole('button', { name: /^(Sat|Sun),/ });
    expect(weekend.length).toBeGreaterThan(0);
    for (const b of weekend) expect(b).toBeDisabled();
    const weekday = screen.getAllByRole('button', { name: /^(Mon|Tue|Wed|Thu|Fri),/ });
    expect(weekday.length).toBeGreaterThan(0);
    for (const b of weekday) expect(b).not.toBeDisabled();
    vi.unstubAllGlobals();
  });
});

describe('phone month dots', () => {
  it('a day with an event renders a clearly-sized (8px) dot in its cell', async () => {
    const ev = backendEvent();
    const start = new Date(); start.setHours(10, 0, 0, 0);
    ev.start = start.toISOString();
    ev.end = new Date(start.getTime() + 3_600_000).toISOString();
    setBackend([ev]);
    render(<CalendarGridWorkbench />);
    const dots = await screen.findAllByTestId('month-day-dot');
    expect(dots.length).toBeGreaterThan(0);
    // 6px dots under the day number were clipped out of the phone row;
    // pin the visible size so they cannot silently shrink back.
    expect(dots[0].className).toMatch(/h-2 w-2/);
  });
});

describe('almanac surface (visual pass round 2)', () => {
  it('Calendar destination absorbs nothing — no Events/Event Timeline/Sessions tabs', async () => {
    const { getDestinationById } = await import('@/lib/destinations');
    expect(getDestinationById('calendar')?.absorbs ?? []).toEqual([]);
  });
  it('masthead shows the period once, with a New button and no floating pill', async () => {
    lensRunMock.mockImplementation(async (_d: string, action: string) => {
      if (action === 'calendars-list') return { data: { ok: true, result: { calendars: [CAL], sharedWithMe: [] } } };
      if (action === 'events-list') return { data: { ok: true, result: { events: [] } } };
      return { data: { ok: true, result: {} } };
    });
    render(<CalendarGridWorkbench />);
    const now = new Date();
    const label = `${now.toLocaleString('en-US', { month: 'long' })} ${now.getFullYear()}`;
    await waitFor(() => expect(screen.getByRole('heading', { name: label })).toBeTruthy());
    expect(screen.getAllByRole('heading', { name: label })).toHaveLength(1);
    expect(screen.getByText(/The Almanac/)).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /New/ }).length).toBeGreaterThan(0);
  });
});
