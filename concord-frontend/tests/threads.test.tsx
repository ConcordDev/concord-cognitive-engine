// The thread rail: the line of records, the step sheet, where records disagree, and undo.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

type Reply = { ok: boolean; result?: unknown; message?: string };
const replies: Record<string, (input: Record<string, unknown>) => Reply> = {};
const lensRun = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ lensRun, api: { get: vi.fn() } }));

import { THREAD_SLOT, ThreadLine } from '@/components/threads/ThreadLine';
import { WorkInMotion, useWorkInMotion } from '@/components/threads/WorkInMotion';
import { WorkThread } from '@/components/threads/WorkThread';
import { HouseRules } from '@/components/threads/HouseRules';
import { SavedButtons } from '@/components/threads/Routines';
import type { Thread, ThreadNode, ThreadStep } from '@/lib/threads';

const node = (kind: string, name: string, status: string, more: Partial<ThreadNode> = {}): ThreadNode =>
  ({ ref: `${kind}:1`, kind, app: kind.split('.')[0], name, status, from: null, title: 'Water heater', href: `/lenses/${kind.split('.')[0]}?at=1`, state: 'live', ...more });
const step = (id: string, label: string, app: string, more: Partial<ThreadStep> = {}): ThreadStep =>
  ({ id, on: 'trades.job:1', app, label, makes: null, ask: false, undo: true, across: false, ready: true, why: null, fields: [], ...more });
const quote = node('trades.quote', 'Quote', 'Customer said yes'), job = node('trades.job', 'Job', 'Not booked');
const book = step('book-job', 'Put it on your calendar', 'calendar', { fields: [
  { name: 'date', label: 'Day', type: 'date', required: true, value: '2027-03-09' }, { name: 'hour', label: 'Start', type: 'hour', value: 9 },
  { name: 'hours', label: 'How long', type: 'select', value: 2, options: [{ value: 1, label: '1 hour' }, { value: 2, label: '2 hours' }] }] });
const base: Thread = { ref: 'trades.job:1', title: 'Water heater', who: 'Lee', nodes: [quote, job], steps: [book, step('finish-job', 'Mark the work done', 'trades'), step('wrap-up', 'Finish this job', 'trades', { across: true, ask: true })], others: [], disagree: [], send: [], hidden: 0, here: 'trades.job:1', next: 'book-job', undo: null };
const booked: Thread = { ...base, nodes: [quote, job, node('calendar.event', 'Booking', 'Tue, Mar 9, 1 PM')], steps: base.steps.slice(1), next: null, undo: { id: 'ho_1', label: 'Put it on your calendar', at: '2027-03-01', by: 'person' } };

const calls = (action: string) => lensRun.mock.calls.map((c) => c[0]).filter((c) => c.action === action).map((c) => c.input);
const wrap = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);
const press = async (name: string | RegExp) => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })); }); };

beforeEach(() => {
  lensRun.mockReset();
  for (const k of Object.keys(replies)) delete replies[k];
  replies.thread = () => ({ ok: true, result: { thread: base } });
  replies.preview = (i) => ({ ok: true, result: { does: [{ app: 'calendar', text: `Adds it on ${(i.input as { date: string }).date}` }] } });
  lensRun.mockImplementation(async ({ action, input }: { action: string; input: Record<string, unknown> }) => ({ data: replies[action]?.(input) ?? { ok: false, message: 'No such action.' } }));
});
afterEach(cleanup);

describe('a thread', () => {
  it('shows each record in order, the one on screen marked and the others leading to their app', async () => {
    wrap(<ThreadLine on="trades.job:1" />);
    const line = within(await screen.findByRole('list'));
    expect(line.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['QuoteCustomer said yes', 'JobNot booked', 'Put it on your calendar']);
    expect(line.getByRole('link', { name: /Quote/ })).toHaveAttribute('href', '/lenses/trades?at=1');
    expect(line.getByText('Job').closest('[aria-current]')).not.toBeNull();
    expect(calls('thread')[0]).toMatchObject({ ref: 'trades.job:1', tz: expect.any(String), today: expect.stringMatching(/^\d{4}-\d\d-\d\d$/) });
  });

  it('says what a step will do as it is filled in, takes it, draws in what it made and offers the way back', async () => {
    const changed = vi.fn();
    wrap(<ThreadLine on="trades.job:1" onChange={changed} />);
    await screen.findByText('Quote');
    await press(/Put it on your calendar/);
    const sheet = within(screen.getByRole('form', { name: 'Put it on your calendar' }));
    expect(sheet.getByLabelText('Day')).toHaveFocus();
    expect(await sheet.findByText('Adds it on 2027-03-09')).toBeInTheDocument();
    expect(sheet.getByRole('option', { name: '1 PM' })).toBeInTheDocument();
    fireEvent.change(sheet.getByLabelText('Day'), { target: { value: '' } });
    expect(sheet.getByRole('button', { name: 'Put it on your calendar' })).toBeDisabled();
    fireEvent.change(sheet.getByLabelText('Day'), { target: { value: '2027-03-10' } });
    fireEvent.change(sheet.getByLabelText('Start'), { target: { value: '13' } });
    expect(await sheet.findByText('Adds it on 2027-03-10')).toBeInTheDocument();
    expect(calls('confirm')).toEqual([]);

    replies.confirm = () => ({ ok: true, result: { said: 'Booked for Wed, Mar 10, 1 PM.', made: 'calendar.event:1', thread: booked } });
    await act(async () => { fireEvent.submit(screen.getByRole('form')); });
    expect(calls('confirm')[0]).toMatchObject({ ref: 'trades.job:1', step: 'book-job', input: { date: '2027-03-10', hour: 13, hours: 2 } });
    expect(await screen.findByRole('status')).toHaveTextContent('Booked for Wed, Mar 10, 1 PM.');
    expect(screen.getByText('Booking').closest('li')).toHaveAttribute('data-fresh', 'true');
    expect(changed).toHaveBeenCalledTimes(1);

    replies.undo = () => ({ ok: true, result: { said: 'Off your calendar.', thread: base } });
    await press('Undo “Put it on your calendar”');
    expect(calls('undo')[0].id).toBe('ho_1');
    expect(await screen.findByText('Off your calendar.')).toBeInTheDocument();
    expect(screen.queryByText('Booking')).toBeNull();
  });

  it('keeps the sheet open with the reason when a step is refused, and says where a finish stopped', async () => {
    wrap(<ThreadLine on="trades.job:1" within="trades" />);
    await screen.findByText('Quote');
    expect(screen.queryByRole('button', { name: 'Mark the work done' })).toBeNull(); // Trades has its own button for that
    await press('Finish this job');
    replies.confirm = () => ({ ok: false, message: 'Change 1 is still waiting.' });
    await act(async () => { fireEvent.submit(screen.getByRole('form')); });
    expect(await screen.findByRole('alert')).toHaveTextContent('Change 1 is still waiting.');
    expect(screen.getByRole('form')).toBeInTheDocument();
    replies.confirm = () => ({ ok: true, result: { said: 'Work done.', made: null, thread: base, stopped: { label: 'Put it in your books', message: 'Your books are in EUR.' } } });
    await act(async () => { fireEvent.submit(screen.getByRole('form')); });
    expect(await screen.findByRole('alert')).toHaveTextContent('Work done. It stopped at “Put it in your books”. Your books are in EUR.');
  });

  it('marks records that disagree and settles them with one of the fixes', async () => {
    const off: Thread = { ...booked, next: 'calendar-follows-job', disagree: [{ id: 'time', between: ['trades.job:1', 'calendar.event:1'], says: 'The job says 2 PM. Your calendar says 9 AM.', fixes: ['calendar-follows-job'] }],
      steps: [step('calendar-follows-job', 'Move it in your calendar', 'calendar')] };
    replies.thread = () => ({ ok: true, result: { thread: off } });
    wrap(<ThreadLine on="trades.job:1" within="calendar" />);
    expect(await screen.findByText('The job says 2 PM. Your calendar says 9 AM.')).toBeInTheDocument();
    expect(within(screen.getByText('Booking').closest('li')!).getByLabelText('Out of step')).toBeInTheDocument();
    await press('Move it in your calendar');
    expect(screen.getByRole('form', { name: 'Move it in your calendar' })).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('form'), { key: 'Escape' });
    expect(screen.queryByRole('form')).toBeNull();
  });

  it('asks for a new customer only when none of yours fits, and reads money however it is typed', async () => {
    const fields: ThreadStep['fields'] = [
      { name: 'customerId', label: 'Customer', type: 'select', other: 'customerName', options: [{ value: 'c1', label: 'Sam' }] }, { name: 'customerName', label: 'New customer', type: 'text' },
      { name: 'amount', label: 'Amount', type: 'money', required: true, value: null }];
    replies.thread = () => ({ ok: true, result: { thread: { ...base, next: 'quote-design', steps: [step('quote-design', 'Quote this design', 'trades', { fields, undo: false })] } } });
    replies.confirm = () => ({ ok: false, message: 'no' });
    wrap(<ThreadLine on="trades.job:1" />);
    await screen.findByText('Quote');
    await press(/Quote this design/);
    expect(screen.queryByRole('textbox', { name: 'New customer' })).toBeNull();
    expect(await screen.findByText('This can’t be undone from here.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '$1,250.50' } });
    fireEvent.change(screen.getByLabelText('Customer'), { target: { value: '' } });
    await act(async () => { fireEvent.submit(screen.getByRole('form')); });
    expect(calls('confirm')).toEqual([]);
    fireEvent.change(screen.getByRole('textbox', { name: 'New customer' }), { target: { value: 'Kim' } });
    await act(async () => { fireEvent.submit(screen.getByRole('form')); });
    expect(calls('confirm')[0].input).toEqual({ customerName: 'Kim', amount: 1250.5 });
  });

  it('says what is in the way, stops suggesting when told to, and links other quotes of the same design', async () => {
    replies.thread = () => ({ ok: true, result: { thread: { ...base, next: 'say-yes', others: [{ ref: 'trades.quote:2', title: 'Arm', who: 'Kim', status: 'Draft', href: '/lenses/trades?quote=2' }], steps: [step('say-yes', 'The customer said yes', 'trades', { ready: false, why: 'Set a price for Labour first.' })] } } });
    replies.mute = () => ({ ok: true, result: { thread: { ...base, next: null, steps: [] } } });
    wrap(<ThreadLine on="trades.job:1" />);
    expect(await screen.findByRole('link', { name: 'Also quoted for Kim' })).toHaveAttribute('href', '/lenses/trades?quote=2');
    await press(/The customer said yes/);
    const form = within(screen.getByRole('form'));
    expect(form.getByText('Set a price for Labour first.')).toBeInTheDocument();
    expect(form.getAllByRole('button').map((b) => b.textContent)).toEqual(['Close', 'Stop suggesting this']);
    await press('Stop suggesting this');
    expect(await screen.findByText('It won’t be suggested here again.')).toBeInTheDocument();
    expect(screen.queryByText('The customer said yes')).toBeNull();
  });

  it('stays out of the way until records are joined, and can be asked again when it fails to load', async () => {
    const { container } = wrap(<ThreadLine on="trades.job:1" min={3} />);
    await waitFor(() => expect(calls('thread')).toHaveLength(1));
    expect(container).toBeEmptyDOMElement();
    expect(wrap(<ThreadLine on={null} />).container).toBeEmptyDOMElement();
    cleanup();
    replies.thread = () => ({ ok: false, message: 'down' });
    wrap(<ThreadLine on="trades.job:2" />);
    expect(screen.getByRole('status', { name: 'Loading the thread' })).toBeInTheDocument();
    expect(await screen.findByRole('alert', {}, { timeout: 4000 })).toHaveTextContent('didn’t load');
    replies.thread = () => ({ ok: true, result: { thread: base } });
    await press('Try again');
    expect(await screen.findByText('Quote')).toBeInTheDocument();
  });
});

describe('in the bar above an app', () => {
  const inBar = async (thread: Thread, props = {}) => {
    replies.thread = () => ({ ok: true, result: { thread } });
    const page = wrap(<><div id={THREAD_SLOT} data-testid="slot" /><p>the app</p><ThreadLine on="trades.job:1" within="trades" {...props} /></>);
    await within(screen.getByTestId('slot')).findByRole('region', { name: 'Thread: Water heater' });
    return page;
  };
  const drop = () => screen.queryByRole('button', { name: 'Finish this job' });

  it('draws itself there, not in the page, and drops the rest down when asked', async () => {
    await inBar(booked);
    expect(within(screen.getByTestId('slot')).getAllByRole('listitem')).toHaveLength(3);
    expect(drop()).toBeNull();
    const more = screen.getByRole('button', { name: 'More on this work' });
    await press('More on this work');
    expect(more).toHaveAttribute('aria-expanded', 'true');
    expect(drop()).toBeInTheDocument();
    fireEvent.keyDown(more, { key: 'Escape' });
    expect(drop()).toBeNull();
    expect(more).toHaveFocus();
    await press('Thread: Water heater. Tue, Mar 9, 1 PM'); // what a phone taps
    expect(drop()).toBeInTheDocument();
    fireEvent.pointerDown(screen.getByText('the app'));
    expect(drop()).toBeNull();
  });

  it('opens the next step under the line and shows how it went, with the way back', async () => {
    await inBar(base);
    await press('Put it on your calendar');
    expect(screen.getByRole('form', { name: 'Put it on your calendar' })).toBeInTheDocument();
    replies.confirm = () => ({ ok: true, result: { said: 'Booked.', made: 'calendar.event:1', thread: booked } });
    await act(async () => { fireEvent.submit(screen.getByRole('form')); });
    expect(await screen.findByRole('status')).toHaveTextContent('Booked.');
    expect(screen.getByRole('button', { name: 'Undo “Put it on your calendar”' })).toBeInTheDocument();
  });

  it('says so in the bar when two records disagree, or a design was never checked', async () => {
    const page = await inBar({ ...booked, disagree: [{ id: 'time', between: ['trades.job:1', 'calendar.event:1'], says: 'The job says 2 PM. Your calendar says 9 AM.', fixes: ['wrap-up'] }] });
    expect(screen.queryByText(/The job says/)).toBeNull();
    await press('Out of step');
    expect(screen.getByText(/The job says/)).toBeInTheDocument();
    page.unmount();
    await inBar({ ...booked, nodes: [{ ...quote, warning: 'This design was not checked.' }, job] });
    await press('Not checked');
    expect(screen.getByText('This design was not checked.')).toBeInTheDocument();
  });

  it('leaves the bar alone while loading, and for one record with nothing to do next', async () => {
    replies.thread = () => ({ ok: true, result: { thread: { ...base, nodes: [quote], steps: [], next: null } } });
    wrap(<><div id={THREAD_SLOT} data-testid="slot" /><ThreadLine on="trades.job:1" within="trades" /></>);
    expect(screen.getByTestId('slot')).toBeEmptyDOMElement();
    await waitFor(() => expect(calls('thread')).toHaveLength(1));
    expect(screen.getByTestId('slot')).toBeEmptyDOMElement();
  });

  it('is a strip in place inside a dialog that covers the bar', async () => {
    replies.thread = () => ({ ok: true, result: { thread: booked } });
    wrap(<><div id={THREAD_SLOT} data-testid="slot" /><div role="dialog"><ThreadLine on="calendar.event:1" min={2} inline="strip" /></div></>);
    expect(await within(screen.getByRole('dialog')).findByRole('region')).toBeInTheDocument();
    expect(screen.getByTestId('slot')).toBeEmptyDOMElement();
    await press('More on this work');
    fireEvent.pointerDown(document.body); // opened in place, so a press elsewhere must not move the page
    expect(drop()).toBeInTheDocument();
  });
});

describe('Send to…', () => {
  const page = node('docs.page', 'Page', '12 words');
  const task = step('to-task', 'Make a task', 'projects', { on: 'docs.page:1', send: true, fields: [
    { name: 'projectId', label: 'Project', type: 'select', options: [{ value: 'p1', label: 'Shed' }], other: 'projectName', otherLabel: 'New project', required: true },
    { name: 'projectName', label: 'Name of the new project', type: 'text' }, { name: 'title', label: 'Task', type: 'text', required: true, value: 'Shed plan' }, { name: 'dueDate', label: 'Due (optional)', type: 'date', value: '2027-03-09' }] });
  const when = step('to-calendar', 'Put it in your calendar', 'calendar', { on: 'docs.page:1', send: true, fields: [
    { name: 'hour', label: 'Start', type: 'select', value: 'all', options: [{ value: 'all', label: 'All day' }, { value: '9', label: '9 AM' }] },
    { name: 'hours', label: 'How long', type: 'select', value: 1, unless: { hour: 'all' }, options: [{ value: 1, label: '1 hour' }] }] });
  const one: Thread = { ...base, ref: 'docs.page:1', here: 'docs.page:1', title: 'Shed plan', nodes: [page], steps: [task, when], next: null, send: [
    { app: 'calendar', name: 'Calendar', as: 'a day', step: 'to-calendar' }, { app: 'projects', name: 'Projects', as: 'a task', step: 'to-task' },
    { app: 'research', name: 'Research', as: 'open it', open: { ref: 'research.note:4', href: '/lenses/research?tab=notes&note=4', title: 'Shed plan' } }] };
  beforeEach(() => { replies.thread = () => ({ ok: true, result: { thread: one } }); });

  it('lists only where this can go, opens what is already there, and sends it with what was filled in', async () => {
    replies.confirm = () => ({ ok: true, result: { said: 'SHE-1 is in Shed.', made: 'projects.task:9', thread: { ...one, nodes: [page, node('projects.task', 'Task', 'To do', { ref: 'projects.task:9', from: 'docs.page:1' })] } } });
    wrap(<ThreadLine on="docs.page:1" within="docs" inline="strip" />);
    await screen.findByRole('region');
    expect(screen.queryByRole('button', { name: 'Make a task' })).toBeNull();
    await press('Send to…');
    const places = within(screen.getByRole('group', { name: 'Send to' }));
    expect(places.getByRole('link', { name: /Research/ })).toHaveAttribute('href', '/lenses/research?tab=notes&note=4');
    await press(/Projects/);
    const sheet = within(screen.getByRole('form', { name: 'Make a task' }));
    expect(sheet.queryByLabelText('Name of the new project')).toBeNull();
    fireEvent.change(sheet.getByLabelText('Project'), { target: { value: '' } });
    expect(sheet.getByRole('option', { name: 'New project' })).toBeInTheDocument();
    fireEvent.change(sheet.getByLabelText('Name of the new project'), { target: { value: 'Garden' } });
    fireEvent.change(sheet.getByLabelText('Due (optional)'), { target: { value: '' } });
    await press('Make a task');
    expect(calls('confirm')[0]).toMatchObject({ ref: 'docs.page:1', view: 'docs.page:1', step: 'to-task', input: { projectName: 'Garden', title: 'Shed plan', dueDate: '' } });
    expect(await screen.findByText('SHE-1 is in Shed.')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Send to' })).toBeNull();
  });

  it('asks how long only when it has a start time, and says when a house rule is in the way', async () => {
    replies.preview = () => ({ ok: true, result: { does: [{ app: 'calendar', text: 'Adds it' }], rule: 'Nothing on Sundays' } });
    wrap(<ThreadLine on="docs.page:1" inline="strip" />);
    await screen.findByRole('region');
    await press('Send to…'); await press(/Calendar/);
    expect(screen.queryByLabelText('How long')).toBeNull();
    fireEvent.change(screen.getByLabelText('Start'), { target: { value: '9' } });
    expect(screen.getByLabelText('How long')).toBeInTheDocument();
    expect(await screen.findByText(/Your rule says “Nothing on Sundays”/)).toBeInTheDocument();
    await press('Not now');
    expect(screen.getByRole('group', { name: 'Send to' })).toBeInTheDocument();
  });

  it('copies a summary, and says so when the browser will not let it', async () => {
    replies.card = () => ({ ok: true, result: { text: 'Shed plan\nPage in Docs. 12 words' } });
    const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('no'));
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    wrap(<ThreadLine on="docs.page:1" inline="strip" />);
    await screen.findByRole('region');
    await press('Send to…'); await press(/Copy a summary/);
    expect(writeText).toHaveBeenCalledWith('Shed plan\nPage in Docs. 12 words');
    expect(await screen.findByText('Copied. Paste it anywhere.')).toBeInTheDocument();
    await press('Send to…'); await press(/Copy a summary/);
    expect(await screen.findByText(/couldn’t be copied/)).toBeInTheDocument();
  });

  it('shows nothing where there is no bar, and draws itself into one', async () => {
    const { rerender, container } = render(<WorkThread on="docs.page:1" within="docs" />);
    expect(container).toBeEmptyDOMElement();
    const slot = document.body.appendChild(Object.assign(document.createElement('div'), { id: THREAD_SLOT }));
    rerender(<QueryClientProvider client={new QueryClient()}><WorkThread on="docs.page:1" within="docs" /></QueryClientProvider>);
    expect(await within(slot).findByRole('button', { name: 'Send to…' })).toBeInTheDocument();
    slot.remove();
  });
});

describe('days and hours to keep free', () => {
  it('adds a rule, says why one cannot be kept, and takes one off', async () => {
    replies.rules = () => ({ ok: true, result: { rules: [], examples: ['Nothing on Sundays'] } });
    replies['rule-add'] = (i) => (i.text === 'Be nice' ? { ok: false, message: 'Only rules about days and hours can be kept.' } : { ok: true, result: { rules: [{ id: 'r1', text: i.text }] } });
    replies['rule-remove'] = () => ({ ok: true, result: { rules: [] } });
    const { container } = wrap(<HouseRules />);
    expect(calls('rules')).toHaveLength(0);
    const box = container.querySelector('details')!;
    await act(async () => { box.open = true; fireEvent(box, new Event('toggle')); });
    const field = await screen.findByLabelText('A new rule');
    fireEvent.change(field, { target: { value: 'Be nice' } }); await press('Add rule');
    expect(await screen.findByRole('alert')).toHaveTextContent('Only rules about days and hours');
    fireEvent.change(field, { target: { value: 'Nothing on Sundays' } }); await press('Add rule');
    expect(await screen.findByText('Nothing on Sundays')).toBeInTheDocument();
    expect(field).toHaveValue('');
    await press('Remove “Nothing on Sundays”');
    await waitFor(() => expect(screen.queryByText('Nothing on Sundays')).toBeNull());
  });
});

describe('work in motion', () => {
  const Home = () => <WorkInMotion read={useWorkInMotion()} />;
  it('lists work still going with the apps it has reached, and opens its thread in place', async () => {
    replies.motion = () => ({ ok: true, result: { count: 7, threads: [
      { ref: 'trades.job:1', title: 'Water heater', who: 'Lee', says: 'Not booked', next: 'Put it on your calendar', disagrees: false, apps: [{ ref: 'a', app: 'trades', name: 'Quote' }, { ref: 'b', app: 'trades', name: 'Job' }] },
      { ref: 'trades.job:2', title: 'Deck', who: '', says: 'The job says 2 PM.', next: 'Move it', disagrees: true, apps: [{ ref: 'c', app: 'calendar', name: 'Booking' }] }] } });
    wrap(<Home />);
    expect(await screen.findByText('Lee · Next: put it on your calendar')).toBeInTheDocument();
    expect(screen.getByText('The job says 2 PM.')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'In quote, job' })).toBeInTheDocument();
    expect(screen.getByText('And 5 more.')).toBeInTheDocument();
    await press(/Water heater/);
    expect(await screen.findByRole('region', { name: 'Thread: Water heater' })).toBeInTheDocument();
    await press(/^Water heater/);
    expect(screen.queryByRole('region')).toBeNull();
  });
});

describe('steps saved as one button', () => {
  const part = (step: string, label: string, app: string, more = {}) => ({ step, label, app, asks: false, always: false, ...more });
  const ready = { id: 'hb_1', name: 'See it through', why: null, begun: false, steps: [part('book-job', 'Put it on your calendar', 'calendar', { asks: true, state: 'next' }), part('finish-job', 'Mark the work done', 'trades', { state: 'later' })] };
  const none = { ready: [], keep: null, undo: null };

  it('shows what it will do, stops for the person, and carries on once they press', async () => {
    replies.thread = () => ({ ok: true, result: { thread: { ...base, routines: { ...none, ready: [ready] } } } });
    wrap(<ThreadLine on="trades.job:1" />);
    await screen.findByText('Quote');
    await press('See it through');
    const sheet = within(screen.getByRole('group', { name: 'See it through' }));
    expect(sheet.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Put it on your calendarStops for you', 'Mark the work done']);
    expect(calls('routine-run')).toEqual([]);
    replies['routine-run'] = () => ({ ok: true, result: { said: '', did: 0, finished: false, thread: { ...base, routines: { ...none, ready: [ready] } }, waiting: { ...book, because: 'You asked to see this one first.' } } });
    await act(async () => { fireEvent.click(sheet.getByRole('button', { name: 'See it through' })); });
    expect(calls('routine-run')[0]).toMatchObject({ id: 'hb_1', ref: 'trades.job:1' });
    expect(await screen.findByText(/“See it through” stopped here. You asked to see this one first./)).toBeInTheDocument();
    expect(calls('confirm')).toEqual([]);
    replies.confirm = () => ({ ok: true, result: { said: 'Booked for Tue.', made: 'calendar.event:1', thread: booked } });
    replies['routine-run'] = () => ({ ok: true, result: { said: 'Work done.', did: 1, finished: true, missed: ['Bill it'], thread: { ...booked, routines: { ...none, undo: { id: 'hb_1', name: 'See it through', count: 2 } } } } });
    await act(async () => { fireEvent.submit(screen.getByRole('form', { name: 'Put it on your calendar' })); });
    expect(calls('confirm')[0]).toMatchObject({ step: 'book-job', routine: 'hb_1' });
    expect(await screen.findByRole('status')).toHaveTextContent('Booked for Tue. Work done. Not possible here: Bill it.');
    replies['routine-undo'] = () => ({ ok: true, result: { said: 'Off your calendar.', thread: base } });
    await press('Undo all 2 from “See it through”');
    expect(calls('routine-undo')[0]).toMatchObject({ id: 'hb_1', ref: 'trades.job:1' });
  });

  it('still says a step was done when carrying on fails', async () => {
    replies.thread = () => ({ ok: true, result: { thread: { ...base, routines: { ...none, ready: [ready] } } } });
    replies['routine-run'] = () => ({ ok: true, result: { said: '', did: 0, finished: false, thread: base, waiting: { ...book, because: 'It needs a day.' } } });
    wrap(<ThreadLine on="trades.job:1" />);
    await screen.findByText('Quote'); await press('See it through');
    await act(async () => { fireEvent.click(within(screen.getByRole('group', { name: 'See it through' })).getByRole('button', { name: 'See it through' })); });
    replies.confirm = () => ({ ok: true, result: { said: 'Booked for Tue.', made: 'calendar.event:1', thread: booked } });
    replies['routine-run'] = () => ({ ok: false, message: 'That button isn’t there any more.' });
    await act(async () => { fireEvent.submit(screen.getByRole('form', { name: 'Put it on your calendar' })); });
    expect(await screen.findByRole('alert')).toHaveTextContent(/Booked for Tue\. It stopped at .* any more\./);
    expect(screen.getByText('Booking')).toBeInTheDocument();
  });

  it('saves the steps just taken, and won’t let billing go unasked', async () => {
    const keep = { name: 'Booking and invoice', from: 'Job', steps: [part('book-job', 'Put it on your calendar', 'calendar', { asks: true }), part('bill-job', 'Bill it', 'trades', { asks: true, always: true })] };
    replies.thread = () => ({ ok: true, result: { thread: { ...booked, routines: { ...none, keep } } } });
    replies['routine-save'] = () => ({ ok: true, result: { said: '“Usual job” is saved.', thread: { ...booked, routines: none } } });
    wrap(<ThreadLine on="trades.job:1" />);
    await screen.findByText('Quote');
    await press('Save these 2 steps as one button');
    const form = within(screen.getByRole('form', { name: 'Save as one button' }));
    expect(form.getByRole('checkbox', { name: /Bill it/ })).toBeDisabled();
    fireEvent.click(form.getByRole('checkbox', { name: /Put it on your calendar/ }));
    fireEvent.change(form.getByLabelText('Name of the button'), { target: { value: 'Usual job' } });
    await act(async () => { fireEvent.submit(screen.getByRole('form')); });
    expect(calls('routine-save')[0]).toMatchObject({ ref: 'trades.job:1', name: 'Usual job', asks: ['bill-job'] });
    expect(await screen.findByRole('status')).toHaveTextContent('is saved');
  });

  it('deletes one only on a second press, and lists them all on Home', async () => {
    replies.thread = () => ({ ok: true, result: { thread: { ...base, routines: { ...none, ready: [ready] } } } });
    replies['routine-remove'] = () => ({ ok: true, result: { routines: [] } });
    const view = wrap(<ThreadLine on="trades.job:1" />);
    await screen.findByText('Quote'); await press('See it through'); await press('Delete button');
    expect(calls('routine-remove')).toEqual([]);
    await press('Press again to delete it');
    expect(await screen.findByRole('status')).toHaveTextContent('The work it did stays.');
    expect(screen.queryByRole('button', { name: 'See it through' })).toBeNull();
    view.unmount();

    replies.routines = () => ({ ok: true, result: { routines: [{ ...ready, starts: 'Job', app: 'trades', appName: 'Trades' }] } });
    wrap(<SavedButtons />);
    const box = screen.getByText('Buttons you’ve saved').closest('details')!;
    await act(async () => { box.open = true; fireEvent(box, new Event('toggle')); });
    expect(await screen.findByText(/Put it on your calendar, then Mark the work done. Starts from a job in Trades./)).toBeInTheDocument();
    await press('Delete “See it through”');
    expect(await screen.findByText(/None yet/)).toBeInTheDocument();
  });
});
