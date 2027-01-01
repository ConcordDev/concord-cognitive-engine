import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FounderApp } from './FounderApp';

const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ api: { get, post } }));

const NOW = Math.floor(Date.now() / 1000);
const sum = (n: number) => ({ in: n, refunded: 0, disputed: 0, fees: 100, sent: 0, other: 0, kept: n - 100, payments: 1 });
const days = Array.from({ length: 30 }, (_, i) => ({ day: new Date((NOW - (29 - i) * 86400) * 1000).toISOString().slice(0, 10), count: i % 3, ...sum(i * 100) }));
const ring = (id: string, name: string, more = {}) => ({ id, name, on: true, ready: true, done: 3, steps: 3, missing: null, waiting: 0, waiting_kind: null, waiting_since: null, people: 4, ...more });
const client = (id: string, name: string, more = {}) => ({ id, name, type: 'auto', operator: 'sam', since: NOW - 9e5, paid: true, turned_on: false, on: true, paid_cents: 20000, steps: [{ id: 'paid', name: 'Paid, or turned on by you', done: true }, { id: 'facts', name: 'The agent knows the business', done: true }, { id: 'owner', name: 'The owner is connected', done: false }], ready: false, websites: ['maple.example'], chat_page: 'https://concord-os.org/ask/maple', facts: 3, waiting: 1, waiting_since: NOW - 700, week: { messages: 9, people: 4 }, last_message: NOW - 700, ai: { spent_micros: 1_200_000, cap_micros: 5_000_000 }, ...more });

let server: Record<string, unknown>, asked: [string, Record<string, unknown>][];
let replies: Record<string, unknown>;
const fresh = () => ({
  '/today': { ok: true, at: NOW, money: { state: 'on', currency: 'usd', test: false, checked_at: NOW, complete: true, today: sum(30000), week: sum(54000), month: sum(168000), days, available: 86550 }, users: { today: 6, all: 1204, open_now: 14 },
    clients: [ring('b2', 'Harbor Yoga'), ring('b1', 'Maple Auto Repair', { waiting: 1, waiting_kind: 'complaint', waiting_since: NOW - 720 }), ring('b3', 'Oak Tailor', { ready: false, done: 1, missing: 'facts' })],
    system: { backup: { last: NOW - 3600, healthy: true }, errors: 0 }, todos: [], needs: [{ level: 'urgent', screen: 'clients', text: 'Dana at Maple Auto Repair has a complaint', since: NOW - 720, due: null, button: 'Reply', focus: 'q1' }] },
  '/todos': { ok: true, todos: [{ id: 't1', text: 'Call the accountant', done: false, at: NOW }] },
  '/money': { ok: true, money: { state: 'on', currency: 'usd', test: true, switched_on: false, checked_at: NOW - 30, complete: false, other_currencies: ['eur'], balance: { available: 86550, pending: 100 }, today: sum(30000), week: sum(54000), month: sum(168000), days, failed: { count: 1, cents: 500 },
    payments: [{ id: 'ch_1', created: NOW - 100, cents: 20000, currency: 'usd', refunded: 5000, status: 'paid', why: null, who: 'Maple Auto', what: 'Agent setup' }, { id: 'ch_2', created: NOW - 9e5, cents: 500, currency: 'usd', refunded: 0, status: 'failed', why: 'Your card was declined.', who: 'Pat', what: 'Coins' }],
    payouts: [{ id: 'po_1', cents: 900, currency: 'usd', status: 'paid', created: NOW - 9e5, arrives: NOW, why: null }, { id: 'po_2', cents: 800, currency: 'usd', status: 'failed', created: NOW, arrives: null, why: 'Closed account.' }],
    disputes: [{ id: 'dp_1', charge: 'ch_9', cents: 4000, currency: 'usd', reason: 'product_not_received', status: 'needs_response', answer_by: NOW + 5e5 }] } },
  '/users': { ok: true, users: { today: 6, week: 31, month: 90, all: 1204, returning: 300, signed_in_week: 80, open_now: 14, tests: 2, days, newest: [{ name: 'mia', joined: NOW - 9e4, last: NOW - 60 }] } },
  '/clients': { ok: true, clients: [client('b1', 'Maple Auto Repair'), client('b4', 'Tidy Home', { on: false, paid: false, paid_cents: 0, chat_page: null, websites: [] }), client('b5', 'Gift', { paid: false, turned_on: true, paid_cents: 0 })], questions: [{ id: 'q1', number: 1, question: 'You scratched my car.', kind: 'complaint', label: 'Complaint', since: NOW - 720, business_id: 'b1', business: 'Maple Auto Repair', customer: 'Dana' }] },
  '/services': { ok: true, sold: [{ name: 'Agent setup', count: 2, cents: 40000, month_count: 1, month_cents: 20000 }], jobs: [{ id: 'b1', kind: 'agent', client: 'Maple Auto Repair', operator: 'sam', stage: 'working', next: 'Still to do: the owner is connected', cents: 20000, since: NOW, due: null }, { id: 'e1', kind: 'audit', client: 'Shine', operator: null, stage: 'sold', next: "Needs the client's signed permission", cents: null, since: NOW, due: NOW + 9e5 }] },
  '/operators': { ok: true, switched_on: true, operators: [{ id: 'sam', label: 'Sam Lee', keys: 1, access: true, since: NOW, last_used: NOW - 500, clients: 3, active_clients: 2, sales: 2, sold_cents: 40000, share_cents: 20000, sent_cents: 5000, waiting_cents: 15000, last_sale: NOW, account: { username: 'samlee', ready: true }, held: 'Ready to send.' }] },
  '/system': { ok: true, system: { up_since: NOW - 9e5, memory: 2.5e9, database: 9e9, disk: { free: 2e11, size: 1e12 }, backup: { last: NOW - 3600, bytes: 1e9, healthy: true, skipped: false, count: 7 }, errors: { hour: 0, day: 2, since: NOW - 8e4, top: [{ source: 'feeds', text: 'timeout', count: 2, last: NOW - 60 }] }, messages: { stuck: 1, failed: 0 }, ai: { agents_month_usd: 1.2, pool_usd: 40, site_day_calls: 10, site_day_usd: 0.1 }, switches: [{ name: 'Payments', on: true, off: '' }, { name: 'Client bot', on: false, off: "The bot's name isn't set." }] },
    history: [{ id: 'a1', title: 'Turn on Gift', lines: [], at: NOW - 60, status: 'done', said: 'Gift is on.', undo: { action: 'client_off', input: { business: 'b5' } } }, { id: 'a2', title: 'Refund Pat $5', lines: [], at: NOW - 90, status: 'unclear', said: 'This was cut off partway.', undo: null }] },
  '/me': { ok: true, name: 'boss', two_step: true, devices: [{ device_id: 'AQID', name: 'Mac', added_at: NOW - 9e5, used_at: NOW }] },
});

const text64 = (s: string) => btoa(s).replace(/=+$/, '');
const PLAN = { ok: true, ask_id: 'ask_1', challenge: text64('challenge'), devices: ['AQID'], title: 'Refund Maple Auto $150', lines: ['Agent setup, paid Jan 12.', "It can't be undone."], button: 'Refund' };
const credentials = { get: vi.fn(), create: vi.fn() };
const buf = (s: string) => new TextEncoder().encode(s).buffer;

beforeEach(() => {
  window.location.hash = '';
  server = fresh(); asked = [];
  replies = { '/ask': PLAN, '/approve': { ok: true, message: '$150 is on its way back.' }, '/cancel': { ok: true } };
  get.mockImplementation(async (url: string) => {
    const r = server[url.replace('/api/founder', '')];
    if (r instanceof Error) throw r;
    return { data: structuredClone(r) };
  });
  post.mockImplementation(async (url: string, body: Record<string, unknown>) => {
    const path = url.replace('/api/founder', ''); asked.push([path, body]);
    const r = replies[path] ?? { ok: true };
    if (r instanceof Error) throw r;
    return { data: structuredClone(r) };
  });
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  vi.stubGlobal('PublicKeyCredential', class {});
  Object.defineProperty(navigator, 'credentials', { configurable: true, value: credentials });
  credentials.get.mockReset().mockResolvedValue({ id: 'AQID', response: { clientDataJSON: buf('{}'), authenticatorData: buf('a'), signature: buf('s') } });
  credentials.create.mockReset().mockResolvedValue({ id: 'BBBB', response: { clientDataJSON: buf('{}'), getAuthenticatorData: () => buf('a'), getPublicKey: () => buf('k'), getPublicKeyAlgorithm: () => -7 } });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); delete (window as unknown as { webkit?: unknown }).webkit; });

const go = async (name: string) => { fireEvent.click(within(screen.getByRole('navigation', { name: 'Dashboard' })).getByRole('button', { name })); await screen.findByRole('heading', { level: 1, name }); };
const kay = async (words: string) => { fireEvent.change(screen.getByRole('textbox', { name: 'Ask Kay' }), { target: { value: words } }); fireEvent.submit(screen.getByRole('textbox', { name: 'Ask Kay' }).closest('form')!); };

describe('Today', () => {
  it('shows what needs the founder, every client round the ring, the list and the money', async () => {
    render(<FounderApp />);
    expect(await screen.findByRole('heading', { level: 1, name: 'One thing needs you' })).toBeInTheDocument();
    expect(screen.getByText('Maple Auto Repair first')).toBeInTheDocument();
    const arcs = within(screen.getByRole('group', { name: '3 clients' })).getAllByRole('button');
    expect(arcs.map((a) => a.getAttribute('aria-label'))).toEqual(['Maple Auto Repair. Waiting on you. Complaint, 12 min', 'Oak Tailor. Being set up. Needs business facts', 'Harbor Yoga. Answering customers. 4 people this week']);
    expect(await screen.findByLabelText('Call the accountant')).toBeInTheDocument();
    expect(screen.getByText('$300')).toBeInTheDocument();
    expect(screen.getByText('$865.50')).toBeInTheDocument();
    fireEvent.mouseEnter(arcs[2]);
    expect(screen.getByRole('heading', { level: 1, name: 'Harbor Yoga' })).toBeInTheDocument();
    fireEvent.mouseLeave(arcs[2]);
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }));
    expect(await screen.findByText('You scratched my car.')).toBeInTheDocument();
  });

  it('opens a client from the ring by keyboard', async () => {
    render(<FounderApp />);
    const arc = await screen.findByRole('button', { name: /^Harbor Yoga\. Answering/ });
    fireEvent.focus(arc); fireEvent.keyDown(arc, { key: 'Enter' });
    expect(await screen.findByRole('heading', { level: 1, name: 'Clients' })).toBeInTheDocument();
  });

  it('shows no numbers when Stripe is off, and says so', async () => {
    (server['/today'] as { money: unknown }).money = { state: 'off' };
    render(<FounderApp />);
    expect(await screen.findByText(/Stripe isn't connected on the server/)).toBeInTheDocument();
    expect(screen.queryByText('in today')).toBeNull();
  });

  it('says it is still trying when the server is silent, and keeps old numbers only with their time', async () => {
    server['/today'] = new Error('down');
    render(<FounderApp />);
    expect(await screen.findByText("Concord isn't answering. Trying again.")).toBeInTheDocument();
    server['/today'] = fresh()['/today'];
    act(() => { window.dispatchEvent(new Event('focus')); });
    expect(await screen.findByText('One thing needs you')).toBeInTheDocument();
    server['/today'] = Object.assign(new Error('no'), { statusCode: 401 });
    act(() => { window.dispatchEvent(new Event('focus')); });
    expect(await screen.findByText(/You're signed out\. Sign in again\. These numbers are from/)).toBeInTheDocument();
  });

  it('ticks, adds, removes and puts back a to-do, and never pretends when the server says no', async () => {
    render(<FounderApp />);
    const box = await screen.findByLabelText('Call the accountant');
    fireEvent.click(box);
    await waitFor(() => expect(asked).toContainEqual(['/todos/t1', { done: true }]));
    expect(box).not.toBeChecked(); // the server's copy hasn't changed, so neither has the screen
    fireEvent.change(screen.getByRole('textbox', { name: 'Add a to-do' }), { target: { value: 'Buy a charger' } });
    fireEvent.submit(screen.getByRole('textbox', { name: 'Add a to-do' }).closest('form')!);
    await waitFor(() => expect(asked).toContainEqual(['/todos', { text: 'Buy a charger' }]));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Remove “Call the accountant”' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Remove “Call the accountant”' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Put it back' }));
    await waitFor(() => expect(asked).toContainEqual(['/todos/t1', { removed: false }]));
    replies['/todos/t1'] = { ok: false, error: 'not_found', message: "That's not on your list any more." };
    await waitFor(() => expect(box).toBeEnabled());
    fireEvent.click(box);
    expect(await screen.findByText("That's not on your list any more.")).toBeInTheDocument();
  });
});

describe('approving', () => {
  const refund = async () => {
    render(<FounderApp />);
    await go('Money');
    fireEvent.click(await screen.findByRole('button', { name: 'Refund' }));
    fireEvent.click(screen.getByRole('button', { name: 'Refund $150' }));
    return screen.findByRole('heading', { name: PLAN.title });
  };
  it('reads the plan back, and only a touch sends it', async () => {
    await refund();
    expect(asked).toEqual([['/ask', { action: 'refund', input: { charge: 'ch_1', cents: 15000, tz: Intl.DateTimeFormat().resolvedOptions().timeZone } }]]);
    for (const line of PLAN.lines) expect(screen.getByText(line)).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Refund' }));
    expect(await screen.findByText('$150 is on its way back.')).toBeInTheDocument();
    const options = credentials.get.mock.calls[0][0].publicKey;
    expect(new TextDecoder().decode(options.challenge)).toBe('challenge');
    expect(options.userVerification).toBe('required');
    expect(asked.at(-1)).toEqual(['/approve', { ask_id: 'ask_1', credential: { id: 'AQID', response: { clientDataJSON: text64('{}'), authenticatorData: text64('a'), signature: text64('s') } } }]);
  });
  it('does nothing when the touch is cancelled, or the founder backs out', async () => {
    credentials.get.mockRejectedValue(Object.assign(new Error('x'), { name: 'NotAllowedError' }));
    await refund();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Refund' }));
    expect(await screen.findByText('It was cancelled or took too long.')).toBeInTheDocument();
    expect(asked.map(([p]) => p)).toEqual(['/ask', '/cancel']);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('button', { name: 'Refund $150' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('heading', { name: PLAN.title })).toBeNull();
    expect(asked.map(([p]) => p)).not.toContain('/approve');
  });
  it("doesn't claim either way when the line drops, and never sends an approval twice by itself", async () => {
    replies['/approve'] = new Error('network');
    await refund();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Refund' }));
    expect(await screen.findByRole('heading', { name: 'Not sure' })).toBeInTheDocument();
    expect(post.mock.calls.filter(([u]) => u.endsWith('/approve'))).toHaveLength(1);
    expect(post.mock.calls.find(([u]) => u.endsWith('/approve'))![2]).toEqual({ concordBackground: true });
  });
  it('sends them to set up a device when there is none', async () => {
    replies['/ask'] = { ok: false, error: 'no_device', message: "Turn on Touch ID first. It's on the System screen." };
    (server['/me'] as { devices: unknown[] }).devices = [];
    render(<FounderApp />);
    await go('Money');
    fireEvent.click(await screen.findByRole('button', { name: 'Refund' }));
    fireEvent.click(screen.getByRole('button', { name: 'Refund $150' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Set it up' }));
    fireEvent.change(await screen.findByLabelText('Your Concord password'), { target: { value: 'pw' } });
    fireEvent.change(screen.getByLabelText('Two-step code'), { target: { value: '123456' } });
    replies['/device/start'] = { ok: true, ask_id: 'ask_2', challenge: text64('new'), user: { id: text64('u1'), name: 'boss' }, known: [] };
    replies['/device/finish'] = { ok: true, message: 'Mac can now approve actions.' };
    fireEvent.submit(screen.getByLabelText('Two-step code').closest('form')!);
    expect(await screen.findByText('Mac can now approve actions.')).toBeInTheDocument();
    expect(asked.at(-2)).toEqual(['/device/start', { password: 'pw', code: '123456' }]);
    expect(credentials.create.mock.calls[0][0].publicKey.authenticatorSelection.userVerification).toBe('required');
  });
  it('sets up a second device with a code from the first', async () => {
    replies['/ask'] = { ...PLAN, title: 'Let another device approve', button: 'Allow one more device' };
    replies['/approve'] = { ok: true, message: 'Made a code for one more device.', shown: { kind: 'code', value: '1234 5678', note: 'Type it on the other device within five minutes.' } };
    render(<FounderApp />);
    await go('System');
    fireEvent.click(await screen.findByRole('button', { name: 'Get a code for another device' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Allow one more device' }));
    expect(await screen.findByText('1234 5678')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('button', { name: 'I have a code. Set up this one' }));
    fireEvent.change(screen.getByLabelText('The code from your other device'), { target: { value: '1234 5678' } });
    replies['/device/start'] = { ok: false, error: 'not_allowed', message: "That code isn't right, or it ran out." };
    fireEvent.submit(screen.getByLabelText('The code from your other device').closest('form')!);
    expect(await screen.findByText("That code isn't right, or it ran out.")).toBeInTheDocument();
    expect(asked.at(-1)).toEqual(['/device/start', { ticket: '1234 5678' }]);
  });
});

describe('the other screens', () => {
  it('shows money with its warnings', async () => {
    render(<FounderApp />);
    await go('Money');
    expect(await screen.findByText(/This is Stripe’s test mode.*New payments are switched off.*the totals are low.*EUR aren’t counted/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Answer it in Stripe' })).toHaveAttribute('href', 'https://dashboard.stripe.com/disputes/dp_1');
    expect(screen.getByText(/Your card was declined/)).toBeInTheDocument();
    expect(screen.getByText(/Closed account/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Refund' }));
    const amount = screen.getByLabelText('How much to give back');
    for (const bad of ['', '0', 'ten', '5.555']) { fireEvent.change(amount, { target: { value: bad } }); expect(amount.closest('form')!.querySelector('button')).toBeDisabled(); }
  });
  it('shows people, services and operators', async () => {
    render(<FounderApp />);
    await go('People');
    expect(await screen.findByText('1,204')).toBeInTheDocument();
    expect(screen.getByText(/2 test accounts are left out/)).toBeInTheDocument();
    await go('Services');
    expect(await screen.findByRole('heading', { name: 'Sold, not started' })).toBeInTheDocument();
    await go('Operators');
    fireEvent.click(await screen.findByRole('button', { name: 'Turn off access' }));
    await waitFor(() => expect(asked.at(-1)).toEqual(['/ask', { action: 'operator_remove', input: { operator: 'sam' } }]));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    fireEvent.change(screen.getByLabelText('Short name, like kay'), { target: { value: 'kim' } });
    fireEvent.click(screen.getByRole('button', { name: 'Make their key' }));
    await waitFor(() => expect(asked.at(-1)).toEqual(['/ask', { action: 'operator_add', input: { operator: 'kim', label: '', username: '' } }]));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Choose where they’re paid' }));
    fireEvent.change(screen.getByLabelText('Their Concord username'), { target: { value: 'sam2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use this account' }));
    await waitFor(() => expect(asked.at(-1)).toEqual(['/ask', { action: 'operator_account', input: { operator: 'sam', username: 'sam2' } }]));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Send the shares you owe' }));
    await waitFor(() => expect(asked.at(-1)).toEqual(['/ask', { action: 'operators_pay', input: {} }]));
  });
  it('answers a customer and turns clients on and off, always by asking first', async () => {
    render(<FounderApp />);
    await go('Clients');
    fireEvent.change(await screen.findByLabelText('Your answer, sent as Maple Auto Repair'), { target: { value: 'So sorry.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send answer' }));
    await waitFor(() => expect(asked.at(-1)).toEqual(['/ask', { action: 'question_answer', input: { question: 'q1', text: 'So sorry.' } }]));
    for (const [button, action, business] of [['Turn on', 'client_on', 'b4'], ['Turn off', 'client_off', 'b5']] as const) {
      fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
      fireEvent.click(screen.getByRole('button', { name: button }));
      await waitFor(() => expect(asked.at(-1)).toEqual(['/ask', { action, input: { business } }]));
    }
    expect(asked.filter(([p]) => p === '/approve')).toHaveLength(0);
  });
  it('shows the machines, what was done, and undo', async () => {
    render(<FounderApp />);
    await go('System');
    expect(await screen.findByText("The bot's name isn't set.")).toBeInTheDocument();
    expect(screen.getByText(/Not sure\. This was cut off partway/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(asked.at(-1)).toEqual(['/ask', { action: 'client_off', input: { business: 'b5' } }]));
  });
});

describe('Kay', () => {
  it('answers from what is on screen, opens screens and keeps the list', async () => {
    render(<FounderApp />);
    await screen.findByText('One thing needs you');
    await screen.findByLabelText('Call the accountant');
    await kay('hey kay, client status');
    expect(await screen.findByText('3 clients, 2 set up. Maple Auto Repair has someone waiting. 1 still being set up.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Clients' })).toBeInTheDocument();
    await kay('add call the bank to my list');
    await waitFor(() => expect(asked.at(-1)).toEqual(['/todos', { text: 'Call the bank' }]));
    await kay("I'm done with the accountant");
    await waitFor(() => expect(asked.at(-1)).toEqual(['/todos/t1', { done: true }]));
    expect(asked.some(([p]) => p === '/ask')).toBe(false);
  });
  it('clears her answer off the page after a while', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      render(<FounderApp />);
      await screen.findByText('One thing needs you');
      await kay('sing me a song');
      expect(await screen.findByText(/don't know that one yet/)).toBeInTheDocument();
      await act(async () => { await vi.advanceTimersByTimeAsync(20_500); });
      expect(screen.queryByText(/don't know that one yet/)).toBeNull();
    } finally { vi.useRealTimers(); }
  });
  it('takes words from the Mac app and hands her answer back to be spoken', async () => {
    const postMessage = vi.fn();
    (window as unknown as { webkit: unknown }).webkit = { messageHandlers: { kay: { postMessage } } };
    render(<FounderApp />);
    await screen.findByText('One thing needs you');
    fireEvent.click(screen.getByRole('button', { name: 'Talk to Kay' }));
    expect(postMessage).toHaveBeenCalledWith({ listen: true });
    await act(async () => { window.dispatchEvent(new CustomEvent('concord:kay-heard', { detail: { text: 'how much today' } })); });
    expect(postMessage).toHaveBeenLastCalledWith({ say: '$300 in today, $540 in the last seven days. $865.50 is ready for your bank.' });
  });
  it('never reads out old numbers as if they were new', async () => {
    const old = server['/today'] as { at: number; money: { today: { in: number } } };
    old.at = NOW - 4000;
    render(<FounderApp />);
    await screen.findByText('One thing needs you');
    const newer = structuredClone(old); newer.at = NOW; newer.money.today.in = 99000;
    server['/today'] = newer;
    await kay('how much today');
    expect(await screen.findByText(/^\$990 in today/)).toBeInTheDocument();
  });
  it('says how old the numbers are when Concord has stopped answering', async () => {
    (server['/today'] as { at: number }).at = NOW - 4000;
    render(<FounderApp />);
    await screen.findByText('One thing needs you');
    server['/today'] = new Error('down');
    await kay('how much today');
    expect(await screen.findByText(/^Concord isn't answering\. These are from .+\. \$300 in today/)).toBeInTheDocument();
  });
});
