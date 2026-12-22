/**
 * Calendar settings, booking pages, the Google-style view, the event rail and
 * search: what is sent, what a refusal says, and that nothing claims success
 * the server or the browser did not give.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import React from 'react';

type Reply = { data: { ok: boolean; result?: unknown; error?: string } };
const h = vi.hoisted(() => ({ calls: [] as { action: string; input: any }[], replies: {} as Record<string, any> }));
vi.mock('@/lib/api/client', () => ({
  api: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
  lensRun: vi.fn(async (a: any, b?: any, c?: any) => {
    const { action, input } = typeof a === 'string' ? { action: b, input: c } : a;
    h.calls.push({ action, input });
    const r = h.replies[action];
    return (typeof r === 'function' ? r(input) : r) ?? { data: { ok: true, result: {} } };
  }),
}));
vi.mock('@/hooks/useSmartPolling', async () => {
  const { useEffect } = await import('react');
  return { useSmartPolling: (fn: () => void) => { useEffect(() => { fn(); }, []); } }; // eslint-disable-line react-hooks/exhaustive-deps
});
vi.mock('@/components/calendar/CalendarKeepMenu', () => ({ CalendarKeepMenu: () => null }));

import { CalendarParityHub } from '@/components/calendar/CalendarParityHub';
import { AppointmentSchedules } from '@/components/calendar/AppointmentSchedules';
import { GCalSection } from '@/components/calendar/GCalSection';
import { EventActionRail } from '@/components/calendar/EventActionRail';
import { CalendarEventSearch } from '@/components/calendar/CalendarEventSearch';

const ok = (result: unknown = {}): Reply => ({ data: { ok: true, result } });
const no = (error: string): Reply => ({ data: { ok: false, error } });
const sent = (action: string) => h.calls.filter((c) => c.action === action).map((c) => c.input);
const click = async (name: string | RegExp, scope: { findByRole: typeof screen.findByRole } = screen) => fireEvent.click(await scope.findByRole('button', { name }));
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const alertSays = async (text: string | RegExp) => waitFor(() => expect(screen.getAllByRole('alert').map((a) => a.textContent).join('|')).toMatch(text));
function clipboard(works: boolean) {
  const writeText = vi.fn(async (_t: string) => { if (!works) throw new Error('denied'); });
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  return writeText;
}
const EV = { id: 'e1', title: 'Standup', start: '2026-12-22T14:00:00.000Z', end: '2026-12-22T15:00:00.000Z' };

beforeEach(() => { h.calls.length = 0; for (const k of Object.keys(h.replies)) delete h.replies[k]; clipboard(true); sessionStorage.clear(); });

describe('Calendar settings', () => {
  const open = async (tab: string) => { render(<CalendarParityHub />); await click(tab); };

  it('shows the counts it was given, and why when it cannot', async () => {
    h.replies['calendar-dashboard-summary'] = ok({ calendarCount: 3, eventsToday: 1, eventsThisWeek: 9, openTasks: 4, overdueTasks: 2, unblockedTasks: 5 });
    render(<CalendarParityHub />);
    expect((await screen.findByText('Events this week')).parentElement).toHaveTextContent('9');
    h.replies['calendar-dashboard-summary'] = no('store offline');
    await click('Refresh dashboard');
    await alertSays('store offline');
  });

  it('connects, syncs, pushes to and disconnects an account; a refused disconnect keeps it listed', async () => {
    h.replies['accounts-list'] = ok({ accounts: [{ id: 'a1', provider: 'google', label: 'Work', icsUrl: '', direction: 'two-way', lastSyncAt: null, lastSyncCount: 0 }] });
    h.replies['subscribe-link'] = ok({ url: '/feed/secret.ics' });
    await open('Account Sync');
    await click('Connect');
    await alertSays('Account label required.');
    type(screen.getByPlaceholderText(/Account label/), 'Home');
    await click('Connect');
    await alertSays('A valid https iCal feed URL is required.');
    type(screen.getByPlaceholderText(/feed URL/), 'https://x.test/a.ics');
    h.replies['accounts-connect'] = ok({ validatedEventCount: 1 });
    await click('Connect');
    expect(await screen.findByText(/holds 1 event\. Sync/)).toBeInTheDocument();
    expect(sent('accounts-connect')).toEqual([{ provider: 'ics', label: 'Home', icsUrl: 'https://x.test/a.ics', direction: 'two-way' }]);

    h.replies['accounts-sync'] = no('feed timed out');
    await click('Sync');
    await alertSays('feed timed out');

    await click('Push event');
    await click('Push');
    await alertSays('Title and start time required.');
    type(screen.getByLabelText('Push event title'), 'Demo');
    type(screen.getByLabelText('Push event start'), '2026-12-22T10:00');
    await click('Push');
    expect(await screen.findByText('Pushed to Google Calendar.')).toBeInTheDocument();
    const { event } = sent('accounts-push-event')[0];
    expect(Date.parse(event.end) - Date.parse(event.start)).toBe(3_600_000);

    h.replies['accounts-disconnect'] = no('try later');
    await click('Disconnect');
    await alertSays('try later');
    expect(screen.getByText('Work')).toBeInTheDocument();
  });

  it('only says the subscribe link was copied when it was, and rotates it', async () => {
    h.replies['subscribe-link'] = ok({ url: '/feed/secret.ics' });
    h.replies['subscribe-rotate'] = ok({ url: '/feed/new.ics' });
    clipboard(false);
    await open('Account Sync');
    await click('Copy subscribe link');
    await alertSays(/blocked copying/);
    expect(screen.queryByText('Copied')).not.toBeInTheDocument();
    const write = clipboard(true);
    await click('Copy subscribe link');
    expect(await screen.findByText('Copied')).toBeInTheDocument();
    expect(write).toHaveBeenCalledWith(`${window.location.origin}/feed/secret.ics`);
    await click('Rotate link');
    expect(await screen.findByText(`${window.location.origin}/feed/new.ics`)).toBeInTheDocument();
  });

  it('shares a calendar, and says so when it could not stop sharing', async () => {
    h.replies['calendars-list'] = ok({ calendars: [{ id: 'c1', name: 'Family', color: '#fff', isDefault: true }] });
    h.replies['calendar-shares-list'] = ok({ shares: [{ id: 's1', calendarId: 'c1', calendarName: 'Family', sharedWith: 'sam', role: 'viewer' }] });
    await open('Sharing');
    await click('Share');
    await alertSays(/Recipient/);
    type(screen.getByPlaceholderText(/Person/), 'kai');
    await click('Share');
    expect(await screen.findByText('They can see it now.')).toBeInTheDocument();
    expect(sent('calendar-share')).toEqual([{ calendarId: 'c1', sharedWith: 'kai', role: 'viewer' }]);
    h.replies['calendar-unshare'] = no('not yours');
    await click('Unshare');
    await alertSays('not yours');
    expect(screen.getByText('sam')).toBeInTheDocument();
  });

  it('snoozes, dismisses and clears reminders; a refusal leaves them pending', async () => {
    h.replies['reminders-due'] = ok({ firedNow: 1, pending: [{ id: 'r1', eventTitle: 'Dentist', occurrenceStart: EV.start, offsetMin: 30, missed: true }] });
    await open('Reminders');
    expect(await screen.findByText('Dentist')).toBeInTheDocument();
    expect(screen.getByText('missed')).toBeInTheDocument();
    await click('Snooze 10m');
    await click('Dismiss');
    h.replies['reminders-acknowledge'] = no('locked');
    await click('Clear all');
    await alertSays('locked');
    expect(sent('reminders-acknowledge')).toEqual([{ id: 'r1', snoozeMin: 10 }, { id: 'r1' }, { all: true }]);
    h.replies['reminders-due'] = no('cannot check');
    await click('Check now');
    await alertSays('cannot check');
  });

  it('adds an all-day out-of-office and deletes only on the second press', async () => {
    h.replies['status-events-list'] = ok({ statusEvents: [{ ...EV, title: 'Vacation', eventCategory: 'ooo', blocksAvailability: true }] });
    await open('Working / OOO');
    await click('Out of office');
    type(screen.getByPlaceholderText(/Vacation/), 'Trip');
    fireEvent.change(screen.getByLabelText('Start'), { target: { value: '2026-12-24T09:00' } });
    fireEvent.click(screen.getByLabelText('All day'));
    await click('Add');
    await waitFor(() => expect(sent('status-event-create')).toHaveLength(1));
    const s = sent('status-event-create')[0];
    expect(s).toMatchObject({ kind: 'out-of-office', detail: 'Trip', allDay: true });
    expect(Date.parse(s.end) - Date.parse(s.start)).toBe(86_400_000);
    h.replies['status-event-create'] = no('overlaps');
    fireEvent.click(screen.getByLabelText('All day'));
    await click('Add');
    await alertSays('overlaps');
    h.replies['events-delete'] = no('locked');
    await click('Delete Vacation');
    expect(sent('events-delete')).toEqual([]);
    await click('Confirm delete Vacation');
    await alertSays('locked');
  });

  it('adds and removes video links, and shows refusals', async () => {
    h.replies['events-list'] = ok({ events: [EV, EV, { ...EV, id: 'e2', title: 'Review', conferenceLink: 'https://meet.test/r' }] });
    await open('Video Links');
    expect(await screen.findAllByText('Standup')).toHaveLength(1);
    h.replies['conference-generate'] = no('no rooms');
    await click('Add link');
    await alertSays('no rooms');
    expect(sent('conference-generate')).toEqual([{ eventId: 'e1', provider: 'jitsi' }]);
    h.replies['conference-clear'] = no('not the host');
    await click('Remove');
    await alertSays('not the host');
  });

  it('sends invites and says how each guest was reached; a refused revoke warns the invite is live', async () => {
    h.replies['events-list'] = ok({ events: [EV] });
    h.replies['invites-list'] = ok({ invites: [{ id: 'i1', guest: 'sam', rsvp: 'accepted', eventId: 'e1', token: 't', eventTitle: 'Standup' }], rsvpCounts: { accepted: 1 } });
    h.replies['invites-send'] = ok({ invites: [{ id: 'i2', guest: 'kai@x.test', rsvp: 'pending', delivery: 'copy', inviteUrl: '/rsvp/tok', ics: 'BEGIN:VCALENDAR' }] });
    await open('Guest RSVP');
    expect(await screen.findByText('accepted: 1')).toBeInTheDocument();
    await click('Send invites');
    await alertSays(/at least one guest/);
    type(screen.getByPlaceholderText(/Guest emails/), 'kai@x.test\n lee ');
    await click('Send invites');
    const reached = await screen.findByLabelText('How each guest was reached');
    expect(sent('invites-send')).toEqual([{ eventId: 'e1', guests: ['kai@x.test', 'lee'], message: '' }]);
    clipboard(false);
    await click('Copy invite link', within(reached) as never);
    await alertSays(`${window.location.origin}/rsvp/tok`);
    clipboard(true);
    await click('Copy invite link', within(reached) as never);
    expect(await within(reached).findByText('Copied')).toBeInTheDocument();
    h.replies['invite-revoke'] = no('');
    await click('Revoke invite');
    await alertSays(/The guest can still answer it/);
  });

  it('checks conflicts, finds free time alone and with others, and hands a pick back', async () => {
    const onUseFreeTime = vi.fn();
    render(<CalendarParityHub onUseFreeTime={onUseFreeTime} />);
    await click('Conflicts & Availability');
    await click('Check conflicts');
    await alertSays('Start and end required.');
    type(screen.getByLabelText('Conflict check start'), '2026-12-22T10:00');
    type(screen.getByLabelText('Conflict check end'), '2026-12-22T11:00');
    h.replies['conflicts-check'] = ok({ conflicts: [{ eventId: 'e1', title: 'Standup', start: EV.start, end: EV.end }] });
    await click('Check conflicts');
    expect(await screen.findByText(/Standup/)).toBeInTheDocument();
    h.replies['conflicts-check'] = ok({ conflicts: [] });
    await click('Check conflicts');
    expect(await screen.findByText(/No conflicts in this window/)).toBeInTheDocument();
    h.replies['availability-find'] = ok({ freeSlots: [] });
    await click('Find slots');
    expect(await screen.findByText(/No free slots of that length/)).toBeInTheDocument();
    h.replies['availability-find'] = no('bad day');
    await click('Find slots');
    await alertSays('bad day');

    type(screen.getByLabelText('Free-time invitees'), 'sam, ghost');
    h.replies['availability-group'] = ok({ slots: [{ start: EV.start, end: EV.end }], people: [{ name: 'sam', tz: 'Europe/London' }], unknown: ['ghost'] });
    const group = screen.getByText('Find a time that works for everyone').parentElement!;
    fireEvent.click(within(group).getAllByRole('button')[0]);
    expect(await screen.findByText(/Not counted .*ghost/)).toBeInTheDocument();
    await click('Use this time');
    expect(onUseFreeTime).toHaveBeenCalled();
    expect(JSON.parse(sessionStorage.getItem('concord:calendar:prefill')!)).toEqual({ start: EV.start, end: EV.end, guests: ['sam', 'ghost'] });
  });

  it('restores from the trash and deletes forever only on the second press', async () => {
    h.replies['events-trash-list'] = ok({ events: [{ ...EV, deletedAt: EV.end }] });
    await open('Trash');
    h.replies['events-restore'] = no('calendar is gone');
    await click('Restore');
    await alertSays('calendar is gone');
    h.replies['events-delete-permanent'] = no('');
    await click('Delete forever');
    expect(sent('events-delete-permanent')).toEqual([]);
    await click('Delete forever?');
    await alertSays('It is still in the trash');
    expect(screen.getByText('Standup')).toBeInTheDocument();
  });
});

describe('Booking pages', () => {
  const S = { id: 's1', title: 'Office hours', description: '', durationMin: 30, availability: { weekdays: [1, 2], startHour: 9, endHour: 17 }, bookingCount: 0, publicToken: 'tok' };
  beforeEach(() => { h.replies['appointment-schedule-list'] = ok({ schedules: [S] }); });

  it('creates a page from the form, after a title', async () => {
    h.replies['appointment-schedule-create'] = ok({ schedule: { id: 's1' } });
    render(<AppointmentSchedules />);
    await click('New');
    await click('Create');
    await alertSays('Give the booking page a title.');
    type(screen.getByPlaceholderText(/Schedule title/), 'Tutoring');
    type(screen.getByLabelText(/Buffer/), '10');
    type(screen.getByLabelText('Questions for guests'), 'Topic?\n\nLevel?');
    await click('Create');
    await waitFor(() => expect(sent('appointment-schedule-create')).toHaveLength(1));
    expect(sent('appointment-schedule-create')[0]).toMatchObject({ title: 'Tutoring', durationMin: 30, startHour: 9, endHour: 17, bufferMin: 10, questions: ['Topic?', 'Level?'] });
    expect(await screen.findByText('No slots on this day.')).toBeInTheDocument();
  });

  it('books a slot, marks the first booking, and a refused cancel keeps it', async () => {
    let bookings: object[] = [];
    h.replies['appointment-slots'] = ok({ slots: [{ startUtc: EV.start, label: '9:00', available: true }, { startUtc: EV.end, label: '10:00', available: false, conflictTitle: 'Standup' }] });
    h.replies['appointment-bookings'] = () => ok({ bookings });
    render(<AppointmentSchedules />);
    await click(/Office hours/);
    expect(await screen.findByRole('button', { name: '10:00' })).toBeDisabled();
    await click('9:00');
    await click('Book');
    expect(await screen.findByText('Your name is required.')).toBeInTheDocument();
    type(screen.getByPlaceholderText('Your name'), 'Sam');
    h.replies['appointment-book'] = no('just taken');
    await click('Book');
    expect(await screen.findByText('just taken')).toBeInTheDocument();
    h.replies['appointment-book'] = () => { bookings = [{ id: 'b1', slotStart: EV.start, bookerName: 'Sam', note: '' }]; return ok({}); };
    await click('Book');
    expect(await screen.findByText(/first booking on this page/)).toBeInTheDocument();
    h.replies['appointment-cancel-booking'] = no('');
    await click('cancel');
    await alertSays('It is still on.');
    expect(screen.getByText('Sam')).toBeInTheDocument();
  });

  it('says when the link was not copied, and when a page was not deleted', async () => {
    clipboard(false);
    render(<AppointmentSchedules />);
    await click('Copy booking link');
    await alertSays(`${window.location.origin}/meet/tok`);
    h.replies['appointment-schedule-delete'] = no('');
    await click('Delete');
    await click('Delete?');
    await alertSays('Guests can still book it');
    h.replies['appointment-schedule-delete'] = () => { h.replies['appointment-schedule-list'] = ok({ schedules: [] }); return ok({}); };
    await click('Delete');
    await click('Delete?');
    expect(await screen.findByText(/No appointment schedules yet/)).toBeInTheDocument();
  });
});

describe('Google-style view', () => {
  // The day cell is a button too, so match the chip itself: it starts with its time.
  const CHIP = /^\d+:\d+ .M Standup/;
  const now = new Date(); now.setHours(10, 0, 0, 0);
  const occ = { ...EV, number: '1', calendarId: 'c1', description: '', location: '', start: now.toISOString(), end: new Date(+now + 3_600_000).toISOString(), allDay: false, recurrence: null, occurrenceStart: now.toISOString(), occurrenceEnd: new Date(+now + 3_600_000).toISOString(), conferenceLink: '' };
  beforeEach(() => {
    h.replies['calendars-list'] = ok({ calendars: [{ id: 'c1', number: '1', name: 'Family', color: '#fff', visible: true, isDefault: true }, { id: 'c2', number: '2', name: 'Work', color: '#000', visible: true, isDefault: false }] });
    h.replies['events-list'] = ok({ events: [occ] });
    h.replies['tasks-list'] = ok({ tasks: [{ id: 't1', number: '1', title: 'Write report', notes: '', dueAt: null, estimateMin: 30, priority: 'high', status: 'todo', blockedEventId: null }, { id: 't2', number: '2', title: 'Old', notes: '', dueAt: null, estimateMin: 5, priority: 'low', status: 'done', blockedEventId: null }] });
  });

  it('keeps an edit open when saving or deleting is refused, and says why inside it', async () => {
    render(<GCalSection />);
    await click(CHIP);
    type(screen.getByPlaceholderText('Title *'), 'Standup 2');
    h.replies['events-update'] = no('read-only calendar');
    await click('Save');
    await alertSays('read-only calendar');
    expect(screen.getByPlaceholderText('Title *')).toHaveValue('Standup 2');
    h.replies['events-delete'] = no('locked');
    await click('Delete', within(screen.getByPlaceholderText('Title *').parentElement!) as never);
    expect(sent('events-delete')).toEqual([]);
    await click('Delete?');
    await alertSays('locked');
    h.replies['events-update'] = ok({});
    await click('Save');
    await waitFor(() => expect(screen.queryByPlaceholderText('Title *')).not.toBeInTheDocument());
    expect(sent('events-update')[1]).toMatchObject({ id: 'e1', title: 'Standup 2', calendarId: 'c1' });
  });

  it('creates an event on the default calendar from week or day view', async () => {
    render(<GCalSection />);
    await screen.findByRole('button', { name: CHIP });
    for (const b of ['Week', 'Next', 'Day', 'Previous', 'Today', 'Month']) await click(b);
    await click('Create event');
    type(screen.getByPlaceholderText('Title *'), 'Lunch');
    type(screen.getByPlaceholderText('Location'), 'Cafe');
    await click('Create');
    await waitFor(() => expect(sent('events-create')[0]).toMatchObject({ title: 'Lunch', location: 'Cafe', calendarId: 'c1' }));
  });

  it('previews a quick add before saving it', async () => {
    render(<GCalSection />);
    type(await screen.findByPlaceholderText(/Quick add/), 'gym at 6');
    h.replies['nl-parse-event'] = ok({});
    await click('Add', { findByRole: async (r: string, o: object) => (await screen.findAllByRole(r as 'button', o)).at(-1)! } as never);
    await alertSays(/Could not parse/);
    h.replies['nl-parse-event'] = ok({ parsed: { title: 'Gym', start: EV.start, end: EV.end, durationMin: 60, recurrence: { freq: 'weekly', interval: 1 } } });
    fireEvent.keyDown(screen.getByPlaceholderText(/Quick add/), { key: 'Enter' });
    expect(await screen.findByText('Gym')).toBeInTheDocument();
    expect(sent('events-create')).toEqual([]);
    await click('Add event');
    await waitFor(() => expect(sent('events-create')[0]).toMatchObject({ title: 'Gym', recurrence: { freq: 'weekly', interval: 1 } }));
  });

  it('adds a calendar and a task; refused toggles and deletes are undone and explained', async () => {
    render(<GCalSection />);
    await screen.findByText('Write report');
    const [addCal, addTask] = screen.getAllByRole('button', { name: 'Add' });
    fireEvent.click(addCal);
    type(screen.getByLabelText('New calendar name'), 'Gym');
    await click('Create');
    await waitFor(() => expect(sent('calendars-create')[0]).toMatchObject({ name: 'Gym' }));
    fireEvent.click(addTask);
    type(screen.getByLabelText('New task title'), 'Call');
    type(screen.getByLabelText('Estimate minutes'), '15');
    await click('Add task');
    await waitFor(() => expect(sent('tasks-create')[0]).toEqual({ title: 'Call', estimateMin: 15, priority: 'medium' }));

    h.replies['calendars-update'] = no('cannot hide');
    await click('Family');
    await alertSays('cannot hide');
    expect(screen.getByRole('button', { name: CHIP })).toBeInTheDocument(); // still visible
    h.replies['calendars-delete'] = no('has guests');
    await click('Delete calendar Work');
    await click('Confirm delete calendar Work');
    await alertSays('has guests');
    const row = screen.getByText('Write report').closest('li')!;
    h.replies['tasks-toggle'] = no('no toggle');
    fireEvent.click(within(row).getAllByRole('button')[0]);
    await alertSays('no toggle');
    h.replies['tasks-delete'] = no('no delete');
    await click('Delete', within(row) as never);
    await alertSays('no delete');
    h.replies['tasks-time-block'] = no('day is full');
    await click('Time-block Write report');
    await alertSays('day is full');
  });

  it('keeps a proposal that could not be placed', async () => {
    render(<GCalSection />);
    h.replies['ai-auto-schedule'] = no('no planner');
    await click(/auto-schedule/);
    await alertSays('no planner');
    h.replies['ai-auto-schedule'] = ok({ proposals: [{ taskId: 't1', title: 'Report block', priority: 'high', estimateMin: 30, proposedStart: EV.start, proposedEnd: EV.end }] });
    await click(/auto-schedule/);
    h.replies['tasks-time-block'] = no('slot taken');
    await click(/Report block/);
    await alertSays('slot taken');
    h.replies['tasks-time-block'] = ok({});
    await click(/Report block/);
    await waitFor(() => expect(screen.queryByRole('button', { name: /Report block/ })).not.toBeInTheDocument());
  });

  it('overlays Google events, hides them without asking the server, and offers to connect when not linked', async () => {
    h.replies['accounts-pull-events'] = ok({ events: [{ id: 'g', summary: 'Flight', start: occ.start, end: occ.end, allDay: false }] });
    const { unmount } = render(<GCalSection />);
    await screen.findByRole('button', { name: CHIP });
    await click('Sync Google');
    expect(await screen.findByRole('button', { name: /^\d+:\d+ .M Flight/ })).toBeInTheDocument();
    await click('Google');
    expect(screen.queryByRole('button', { name: /^\d+:\d+ .M Flight/ })).not.toBeInTheDocument();
    expect(sent('calendars-update')).toEqual([]);
    unmount();
    h.replies['accounts-pull-events'] = no('no_token');
    render(<GCalSection />);
    await click('Sync Google');
    await click('Connect Google');
    await waitFor(() => expect(sent('accounts-connect-google')).toHaveLength(1));
  });
});

describe('Event rail', () => {
  const EVENT = { id: 'e1', title: 'Design review', startDate: new Date(EV.start), endDate: new Date(EV.end), eventType: '', collaborators: ['sam@x.test', 'kai'], reminders: [{ time: 1, unit: 'days' as const }] };

  it('sends invites, copies the link only when the browser allows, and shows failures per guest', async () => {
    h.replies['invites-send'] = ok({ invites: [{ guest: 'kai', delivery: 'copy', inviteUrl: '/rsvp/k', ics: 'X' }] });
    render(<EventActionRail event={EVENT} />);
    clipboard(false);
    await click(/Send invites/);
    await click('Copy invite link');
    expect(await screen.findByText(/blocked copying.*\/rsvp\/k/)).toBeInTheDocument();
    clipboard(true);
    await click('Copy invite link');
    expect(await screen.findByText('Invite link copied.')).toBeInTheDocument();
    h.replies['invites-send'] = no('mail is down');
    await click(/Send invites/);
    expect(await screen.findByText('mail is down')).toBeInTheDocument();
  });

  it('adds the hour-before reminder to the ones already set', async () => {
    render(<EventActionRail event={EVENT} />);
    await click(/Remind me/);
    expect(await screen.findByText('Reminder set for 1 hour before.')).toBeInTheDocument();
    expect(sent('events-update')).toEqual([{ id: 'e1', reminders: [1440, 60] }]);
    h.replies['events-update'] = no('view only');
    await click(/Remind me/);
    expect(await screen.findByText('view only')).toBeInTheDocument();
  });

  it('names what overlaps with the nearest free slot, and downloads the calendar file', async () => {
    h.replies['conflicts-check'] = ok({ conflicts: [{ eventId: 'e2', title: 'Lunch', start: EV.start, end: EV.end }] });
    h.replies['availability-find'] = ok({ freeSlots: [{ start: EV.end, end: EV.end }] });
    render(<EventActionRail event={EVENT} />);
    await click(/Check conflicts/);
    expect(await screen.findByText(/Conflicts with Lunch .*Nearest free slot/)).toBeInTheDocument();
    h.replies['conflicts-check'] = no('cannot check');
    await click(/Check conflicts/);
    expect(await screen.findByText('cannot check')).toBeInTheDocument();

    URL.createObjectURL = vi.fn(() => 'blob:x'); URL.revokeObjectURL = vi.fn();
    const names: string[] = [];
    const spy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
    h.replies['ical-export'] = no('export refused');
    await click(/Download .ics/);
    expect(await screen.findByText('export refused')).toBeInTheDocument();
    h.replies['ical-export'] = ok({ ics: 'BEGIN:VCALENDAR' });
    await click(/Download .ics/);
    expect(await screen.findByText('Downloaded .ics.')).toBeInTheDocument();
    expect(names).toEqual(['Design_review.ics']);
    expect(sent('ical-export')[1].events[0]).toMatchObject({ uid: 'e1', attendeeEmails: ['sam@x.test'], reminders: [1440] });
    spy.mockRestore();
  });
});

describe('Event search', () => {
  it('finds events, jumps to the day picked, and tells no match from a failure', async () => {
    const onPick = vi.fn();
    render(<CalendarEventSearch onPick={onPick} />);
    const box = screen.getByLabelText('Search events');
    h.replies['events-search'] = ok({ events: [{ ...EV, allDay: false, location: 'Room 2', recurring: true }], total: 40 });
    type(box, 'stand');
    fireEvent.click(await screen.findByRole('button', { name: /Standup.*repeats.*Room 2/ }));
    expect(onPick).toHaveBeenCalledWith(new Date(EV.start));
    expect(box).toHaveValue('');
    h.replies['events-search'] = ok({ events: [], total: 0 });
    type(box, 'zzz');
    expect(await screen.findByText('No events match “zzz”.')).toBeInTheDocument();
    h.replies['events-search'] = no('index offline');
    type(box, 'yyy');
    await alertSays('index offline');
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
  });
});
