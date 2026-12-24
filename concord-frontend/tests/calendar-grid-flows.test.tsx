/**
 * The main calendar grid: what a create, edit, delete, undo, share or reminder
 * sends, and that a refusal puts things back and says why.
 */
import { describe, it, expect, vi, beforeEach, onTestFinished } from 'vitest';
import { screen, fireEvent, waitFor, within } from '@testing-library/react';
import { render } from './render-with-queries';
import React from 'react';

const h = vi.hoisted(() => ({ calls: [] as { action: string; input: any }[], replies: {} as Record<string, any>, toast: [] as string[], get: null as any }));
vi.mock('@/lib/api/client', () => ({
  api: { get: (...a: unknown[]) => h.get(...a), post: vi.fn(), delete: vi.fn() },
  lensRun: vi.fn(async (a: any, b?: any, c?: any) => {
    const { action, input } = typeof a === 'string' ? { action: b, input: c } : a;
    h.calls.push({ action, input });
    const r = h.replies[action];
    return (typeof r === 'function' ? r(input) : r) ?? { data: { ok: true, result: {} } };
  }),
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/store/ui', () => ({ useUIStore: Object.assign(() => {}, { getState: () => ({ addToast: (t: { message: string }) => h.toast.push(t.message) }) }) }));
vi.mock('@/components/calendar/CalendarKeepMenu', () => ({ CalendarKeepMenu: () => null }));
vi.mock('@/components/calendar/CalendarEventSearch', () => ({ CalendarEventSearch: () => null }));

import { CalendarGridWorkbench } from '@/components/calendar/CalendarGridWorkbench';

const ok = (result: unknown = {}) => ({ data: { ok: true, result } });
const no = (error: string) => ({ data: { ok: false, error } });
const sent = (action: string) => h.calls.filter((c) => c.action === action).map((c) => c.input);
const click = async (name: string | RegExp, scope?: HTMLElement) => fireEvent.click(await (scope ? within(scope) : screen).findByRole('button', { name }));
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });

const FAMILY = { id: 'c1', number: '1', name: 'Family', color: '#5E7F4A', visible: true, isDefault: true };
const WORK = { ...FAMILY, id: 'c2', name: 'Work', isDefault: false };
const start = new Date(Date.now() + 86_400_000); start.setHours(10, 0, 0, 0);
const event = (over: object = {}) => ({
  id: 'e1', number: 'E1', calendarId: 'c1', title: 'Soccer', description: '', location: '', start: start.toISOString(), end: new Date(+start + 3_600_000).toISOString(),
  allDay: false, recurrence: null, reminders: [], attendees: [], conferenceLink: '', calendarName: 'Family', calendarColor: '#5E7F4A', accessRole: null, createdAt: start.toISOString(), ...over,
});

beforeEach(() => {
  h.calls.length = 0; h.toast.length = 0; sessionStorage.clear();
  for (const k of Object.keys(h.replies)) delete h.replies[k];
  h.get = vi.fn(async () => ({ data: { users: [{ id: 'u1', username: 'kai', displayName: 'Kai' }] } }));
  h.replies['calendars-list'] = ok({ calendars: [FAMILY, WORK], sharedWithMe: [] });
  h.replies['events-list'] = ok({ events: [event()] });
});
const agenda = async () => { const r = render(<CalendarGridWorkbench />); await click('agenda'); return r; };
const openNew = async () => { fireEvent.click((await screen.findAllByRole('button', { name: /New/ }))[0]); return screen.findByRole('dialog', { name: 'Schedule Event' }); };

describe('creating', () => {
  it('sends everything typed, checks guests against real people, and names the calendar saved to', async () => {
    h.replies['conflicts-check'] = ok({ conflicts: [{ eventId: 'e1', title: 'Soccer', start: event().start, end: event().end }] });
    h.replies['availability-find'] = ok({ freeSlots: [{ start: event().end, end: event().end }] });
    h.replies['events-create'] = ok({ event: { id: 'e9' } });
    await agenda();
    const d = await openNew();
    expect(within(d).getByRole('button', { name: 'Schedule' })).toBeDisabled(); // needs a title
    type(within(d).getByPlaceholderText('Add title'), 'Dentist');
    await click('Family', d);
    type(within(d).getByLabelText('Calendar'), 'c2');
    type(within(d).getByPlaceholderText('Location or address'), 'Main St');
    type(within(d).getByLabelText('Description (optional)'), 'Bring forms');
    await click(/1 hour/, d);
    expect(await within(d).findByText(/Conflicts with 1 existing event/, undefined, { timeout: 3000 })).toBeInTheDocument();

    const guest = within(d).getByPlaceholderText('@username or email');
    type(guest, 'ghost');
    await click('Add', d);
    expect(await within(d).findByText(/No Concord user @ghost/)).toBeInTheDocument();
    type(guest, '@kai');
    await click('Add', d);
    expect(await within(d).findByText('@kai')).toBeInTheDocument();
    type(guest, 'sam@x.test');
    fireEvent.keyDown(guest, { key: 'Enter' });
    type(guest, 'SAM@x.test');
    await click('Add', d);
    expect(await within(d).findByText('Already added.')).toBeInTheDocument();

    await click(/^(Save|Schedule|Create)/, d);
    expect(await screen.findByText('Saved to Work.')).toBeInTheDocument();
    expect(sent('events-create')).toHaveLength(1);
    expect(sent('events-create')[0]).toMatchObject({ title: 'Dentist', calendarId: 'c2', location: 'Main St', attendees: ['@kai', 'sam@x.test'], reminders: [60] });
  });

  it('pencils a new event in, and inks it only once the server has saved it', async () => {
    let save = (_: unknown) => {};
    h.replies['events-create'] = new Promise((r) => { save = r; }) as never;
    render(<CalendarGridWorkbench />);
    const chip = (name: RegExp) => screen.findAllByRole('button', { name }).then((all) => all.find((b) => b.classList.contains('alm-chip'))!);
    const d = await openNew();
    type(within(d).getByPlaceholderText('Add title'), 'Dentist');
    await click('Schedule', d);
    expect(await chip(/Dentist/)).toHaveClass('alm-pencilled');
    expect(await chip(/Dentist/)).not.toHaveAttribute('data-inked');
    save(ok({ event: { id: 'e9' } }));
    await waitFor(async () => expect(await chip(/Dentist/)).toHaveAttribute('data-inked', 'true'));
    expect(await chip(/Dentist/)).not.toHaveClass('alm-pencilled');
  });

  it('takes a refused event back off the calendar and says it was not saved', async () => {
    h.replies['events-create'] = no('calendar is full');
    await agenda();
    const d = await openNew();
    type(within(d).getByPlaceholderText('Add title'), 'Ghost event');
    await click(/^(Save|Schedule|Create)/, d);
    expect(await screen.findByText(/calendar is full/)).toBeInTheDocument();
    expect(screen.queryByText('Ghost event')).not.toBeInTheDocument();
  });

  it('will not save an end before its start', async () => {
    await agenda();
    const d = await openNew();
    type(within(d).getByPlaceholderText('Add title'), 'Backwards');
    const [, end] = d.querySelectorAll<HTMLInputElement>('input[type="datetime-local"]');
    fireEvent.focus(end);
    type(end, '2020-01-01T10:00');
    await click(/^(Save|Schedule|Create)/, d);
    expect(await within(d).findByRole('alert')).toHaveTextContent('The end has to be after the start');
    expect(sent('events-create')).toEqual([]);
  });
});

describe('changing', () => {
  it('edits one event in place', async () => {
    h.replies['events-update'] = ok({ event: { id: 'e1' } });
    await agenda();
    await click(/Soccer/);
    await click('Edit', await screen.findByRole('dialog', { name: 'Soccer' }));
    const d = await screen.findByRole('dialog', { name: 'Schedule Event' });
    type(within(d).getByPlaceholderText('Add title'), 'Football');
    await click(/^(Save|Schedule|Create|Update)/, d);
    expect(await screen.findByRole('button', { name: /Football/ })).toBeInTheDocument();
    expect(sent('events-update')[0]).toMatchObject({ id: 'e1', title: 'Football' });
  });

  it('deletes with an undo, and puts a refused delete back', async () => {
    await agenda();
    await click(/Soccer/);
    h.replies['events-delete'] = no('view only');
    await click('Delete', await screen.findByRole('dialog', { name: 'Soccer' }));
    await waitFor(() => expect(h.toast).toEqual(['view only']));
    await click(/Soccer/);
    h.replies['events-delete'] = ok({});
    await click('Delete', await screen.findByRole('dialog', { name: 'Soccer' }));
    expect(await screen.findByText('Deleted “Soccer”.')).toBeInTheDocument();
    h.replies['events-restore'] = no('already purged');
    await click('Undo');
    await waitFor(() => expect(h.toast).toEqual(['view only', 'already purged']));
  });

  it('asks which occurrences of a series to delete before sending anything', async () => {
    h.replies['events-list'] = ok({ events: [event({ recurrence: { freq: 'weekly', interval: 1 }, occurrenceStart: event().start, occurrenceEnd: event().end, occurrenceKey: event().start })] });
    await agenda();
    await click(/Soccer/);
    await click('Delete', await screen.findByRole('dialog', { name: 'Soccer' }));
    expect(sent('events-delete')).toEqual([]);
    await click('This event');
    await waitFor(() => expect(sent('events-delete')).toEqual([{ id: 'e1', scope: 'this', occurrenceKey: event().start }]));
  });
});

describe('the margin', () => {
  it('hides, shares, adds and deletes calendars, and explains each refusal', async () => {
    render(<CalendarGridWorkbench />);
    await click('Calendars');
    h.replies['calendars-update'] = no('cannot hide');
    fireEvent.click(screen.getAllByRole('button', { name: /^Family/ })[0]);
    await waitFor(() => expect(h.toast).toEqual(['cannot hide']));

    await click('Share calendar Family');
    await click('Share');
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter a username or email.');
    type(screen.getByLabelText('Share with'), 'ghost');
    type(screen.getByLabelText('Share role'), 'editor');
    h.replies['calendar-share'] = no('No one called ghost');
    await click('Share');
    expect(await screen.findByText('No one called ghost')).toBeInTheDocument();
    h.replies['calendar-share'] = ok({});
    await click('Share');
    expect(await screen.findByText('They can see it now.')).toBeInTheDocument();
    expect(sent('calendar-share')[1]).toEqual({ calendarId: 'c1', sharedWith: 'ghost', role: 'editor' });

    await click('Add calendar');
    type(screen.getByLabelText('New calendar name'), 'Gym');
    h.replies['calendars-create'] = no('name taken');
    await click('Create calendar');
    expect(await screen.findByText('name taken')).toBeInTheDocument();
    await click('Delete calendar Work');
    expect(sent('calendars-delete')).toEqual([]);
    h.replies['calendars-delete'] = no('has guests');
    await click('Confirm delete calendar Work');
    await waitFor(() => expect(h.toast).toEqual(['cannot hide', 'has guests']));
  });

  it('snoozes and dismisses due reminders; a refusal is said out loud', async () => {
    h.replies['reminders-due'] = ok({ pending: [{ id: 'r1', eventTitle: 'Pills', occurrenceStart: event().start, offsetMin: 10, missed: true }] });
    render(<CalendarGridWorkbench />);
    expect(await screen.findByText('Pills')).toBeInTheDocument();
    await click('Snooze 10m');
    h.replies['reminders-acknowledge'] = no('reminder locked');
    await click('Dismiss');
    await waitFor(() => expect(h.toast).toEqual(['reminder locked']));
    expect(sent('reminders-acknowledge')).toEqual([{ id: 'r1', snoozeMin: 10 }, { id: 'r1' }]);
    expect(screen.getByText('Pills')).toBeInTheDocument();
  });

  it('shows the event in every view, and says so when the calendar cannot load', async () => {
    // The event is at 10:00 today and the agenda lists only what has not started,
    // so hold the clock at 08:00: on the real clock this failed after 10:00.
    vi.useFakeTimers({ toFake: ['Date'], now: +start - 26 * 3_600_000 });
    onTestFinished(() => { vi.useRealTimers(); });
    h.replies['events-list'] = ok({ events: [event({ start: new Date(+start - 86_400_000).toISOString(), end: new Date(+start - 82_800_000).toISOString() })] });
    const { unmount } = render(<CalendarGridWorkbench />);
    for (const v of ['month', 'week', 'day', 'agenda']) {
      await click(v);
      expect((await screen.findAllByText(/Soccer/)).length).toBeGreaterThan(0);
    }
    for (const v of ['month', 'week', 'day']) { await click(v); for (const b of ['Next', 'Previous']) fireEvent.click(screen.getAllByRole('button', { name: b })[0]); }
    await click('Today');
    unmount();
    h.replies['events-list'] = no('store offline');
    render(<CalendarGridWorkbench />);
    expect(await screen.findByText(/store offline/)).toBeInTheDocument();
  });
});
