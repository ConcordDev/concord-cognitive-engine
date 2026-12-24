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
import type { Thread, ThreadNode, ThreadStep } from '@/lib/threads';

const node = (kind: string, name: string, status: string, more: Partial<ThreadNode> = {}): ThreadNode =>
  ({ ref: `${kind}:1`, kind, app: kind.split('.')[0], name, status, from: null, title: 'Water heater', href: `/lenses/${kind.split('.')[0]}?at=1`, state: 'live', ...more });
const step = (id: string, label: string, app: string, more: Partial<ThreadStep> = {}): ThreadStep =>
  ({ id, on: 'trades.job:1', app, label, makes: null, ask: false, undo: true, across: false, ready: true, why: null, fields: [], ...more });
const quote = node('trades.quote', 'Quote', 'Customer said yes'), job = node('trades.job', 'Job', 'Not booked');
const book = step('book-job', 'Put it on your calendar', 'calendar', { fields: [
  { name: 'date', label: 'Day', type: 'date', required: true, value: '2027-03-09' }, { name: 'hour', label: 'Start', type: 'hour', value: 9 },
  { name: 'hours', label: 'How long', type: 'select', value: 2, options: [{ value: 1, label: '1 hour' }, { value: 2, label: '2 hours' }] }] });
const base: Thread = { ref: 'trades.job:1', title: 'Water heater', who: 'Lee', nodes: [quote, job], steps: [book, step('finish-job', 'Mark the work done', 'trades'), step('wrap-up', 'Finish this job', 'trades', { across: true, ask: true })], others: [], disagree: [], next: 'book-job', undo: null };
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
    expect(screen.getByText('5 more in Trades.')).toBeInTheDocument();
    await press(/Water heater/);
    expect(await screen.findByRole('region', { name: 'Thread: Water heater' })).toBeInTheDocument();
    await press(/^Water heater/);
    expect(screen.queryByRole('region')).toBeNull();
  });
});
