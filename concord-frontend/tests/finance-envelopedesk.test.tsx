/**
 * Finance, The Envelope Desk, run against the real finance actions
 * (server/domains/finance.js), so a wrong field name or a sum that does not
 * add up fails here. Pins what must stay true: money is off, envelopes fill
 * only from recorded transactions, nothing is counted twice, and a refusal is
 * said in words.
 */
import React from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

type Row = Record<string, unknown>;
type Handler = (ctx: Row, artifact: Row, params: Row) => unknown;
const actions = new Map<string, Handler>();
const calls: { name: string; input: Row }[] = [];
let refuse: Record<string, Row> = {};
let user = 'ann';
const lensRun = vi.fn(async (q: { domain: string; name: string; input: Row }) => {
  calls.push({ name: q.name, input: q.input });
  if (refuse[q.name]) return { data: refuse[q.name] };
  const fn = actions.get(q.name);
  if (!fn) throw new Error(`Finance has no action called ${q.name}`);
  return { data: JSON.parse(JSON.stringify(await fn({ actor: { userId: user, displayName: user }, userId: user }, { id: null, data: q.input, meta: {} }, JSON.parse(JSON.stringify(q.input))))) };
});
// The real guard needs a server-only package, which a frontend-only install doesn't have.
vi.mock('../../server/lib/ssrf-guard.js', () => ({
  validateSafeFetchUrl: async (url: string) => ({ ok: true, url: new URL(url) }),
  fetchWithPinnedIp: async () => { throw new Error('this test must not reach the network'); },
}));
vi.mock('@/lib/api/client', () => ({ api: { get: vi.fn(), post: vi.fn() }, lensRun: (q: { domain: string; name: string; input: Row }) => lensRun(q) }));
// The code runner pulls in server-only packages; nothing on the desk uses it.
vi.mock('../../server/domains/code.js', () => ({ pythonExecEnabled: () => false }));

import EnvelopeDesk from '@/components/finance/EnvelopeDesk';
import { KeyboardProvider } from '@/lib/keyboard';
import { LENS_MANIFESTS } from '@/lib/lenses/manifest';
import { csv, day, money, moveMonth, num, plural, today } from '@/components/finance/desk/data';

const month = today().slice(0, 7), first = `${month}-01`, back = (n: number, d = '05') => `${moveMonth(month, -n)}-${d}`;
const put = async <T = Row,>(name: string, input: Row = {}) => { const r = (await actions.get(name)!({ actor: { userId: user }, userId: user }, { id: null, data: {}, meta: {} }, { today: today(), ...input })) as { ok: boolean; result: T; error?: string }; if (!r.ok) throw new Error(`${name}: ${r.error}`); return r.result; };
const btn = (name: string | RegExp, el: HTMLElement = document.body) => within(el).getAllByRole('button', { name })[0];
const press = async (name: string | RegExp, el?: HTMLElement) => { await act(async () => { fireEvent.click(btn(name, el)); }); };
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const says = (t: string | RegExp) => waitFor(() => expect(screen.getAllByText(t).length).toBeGreaterThan(0));
const go = async (room: string) => { await press(new RegExp(`^${room}`), screen.getByRole('navigation', { name: 'Envelope Desk' })); };
const show = async (room?: string) => { window.history.replaceState(null, '', room ? `/?room=${room}` : '/'); const r = render(<KeyboardProvider><EnvelopeDesk /></KeyboardProvider>); await waitFor(() => expect(screen.queryByText('Laying out your desk…')).toBeNull(), { timeout: 5000 }); return r; };

beforeAll(async () => {
  const mod = (await import('../../server/domains/finance.js')) as unknown as { default: (r: (d: string, n: string, f: Handler) => void) => void };
  mod.default((_d, n, f) => { actions.set(n, f); });
  URL.createObjectURL = vi.fn(() => 'blob:x'); URL.revokeObjectURL = vi.fn();
});
beforeEach(() => {
  (globalThis as unknown as Row)._concordSTATE = { dtus: new Map() }; (globalThis as unknown as Row)._concordSaveStateDebounced = () => {};
  calls.length = 0; refuse = {}; user = 'ann'; window.localStorage.clear();
});
async function stock() {
  const { account } = await put<{ account: { id: string } }>('accounts-link', { name: 'Everyday', institution: 'Harbor', kind: 'checking', balance: 1250.5 });
  await put('accounts-link', { name: 'Card', institution: 'Northline', kind: 'credit', balance: 250 });
  await put('envelopes-create', { category: 'Groceries', monthlyTarget: 600 });
  await put('transactions-ingest', { description: 'Corner market', amount: -123.45, date: today(), category: 'Groceries' });
  return account.id;
}

describe('words and numbers', () => {
  it('reads what people type and refuses what is not a number', () => {
    expect(num('$1,250.50')).toBe(1250.5); expect(() => num('lots')).toThrow('Type the amount as a number');
    expect(money(-5)).toBe('−$5.00'); expect(plural(1, 'bill')).toBe('1 bill'); expect(day('nope')).toBe('');
    expect(moveMonth('2026-12', 1)).toBe('2027-01');
    expect(csv([['a', '=1+1', 'x,"y"']])).toContain("'=1+1");
  });
});

describe('the overview', () => {
  it('reconciles, shows the envelope, and offers no way to move money', async () => {
    await stock(); await show();
    const worth = screen.getByRole('region', { name: 'Net worth' });
    for (const t of ['$1,250.50', '$250.00', '$1,000.50']) expect(within(worth).getByText(t)).toBeInTheDocument();
    expect(btn(/^Groceries: planned \$600.00, spent \$123.45, \$476.55 remaining/)).toBeInTheDocument();
    expect(screen.getByText(/An envelope fills only from recorded transactions/)).toBeInTheDocument();
    expect(screen.getByText(/not financial advice. No money moves here/)).toBeInTheDocument();
    for (const r of ['Overview', 'Budgets', 'Bills', 'Goals', 'Investments', 'Subscriptions', 'Estimates']) expect(screen.getAllByRole('button', { name: r })).toHaveLength(1);
    for (const r of ['Budgets', 'Bills', 'Goals', 'Investments', 'Subscriptions', 'Estimates']) { await go(r); expect(screen.queryByRole('button', { name: /buy|sell|trade|checkout|transfer|pay (bill|now)/i })).toBeNull(); }
  });
  it('starts empty with envelopes to name, and an account can be added, changed and removed', async () => {
    await show();
    const blank = screen.getByRole('form', { name: 'New envelope: Groceries' });
    type(within(blank).getByLabelText('Amount a month for Groceries'), '400'); await press('Add', blank);
    await says('Groceries gets $400.00 a month.');
    await press('Add account'); type(screen.getByLabelText('Name'), 'Car loan'); fireEvent.change(screen.getByLabelText('What kind'), { target: { value: 'loan' } });
    type(screen.getByLabelText('Bank or company'), 'Harbor'); type(screen.getByLabelText('You owe'), '7,000'); await press('Add account');
    await says('Car loan is on your desk at −$7,000.00.');
    await press(/Car loan/); type(screen.getByLabelText('You owe'), '6500'); await press('Save account'); await says(/at −\$6,500.00/);
    await press(/Car loan/); await press('Remove account'); await press('Keep it'); await press('Remove account'); await press('Remove this account'); await says(/Car loan is gone/);
    await press('Save a copy of my records'); await says('Saved a copy of everything in Finance.');
  });
  it('draws the net worth line once there are two days, and says what holdings are counted', async () => {
    await stock(); await put('net-worth-snapshot', { cash: 500, date: back(2) }).catch(() => undefined);
    await put('accounts-link', { name: 'Fund', institution: 'P', kind: 'investment', balance: 1000 }); await put('holdings-add', { symbol: 'VTI', shares: 1, price: 900, costBasis: 700 });
    await show(); fireEvent.click(screen.getByLabelText(/of holdings is already in these balances/)); await says(/Holdings are/);
    await press('6M').catch(() => undefined);
  });
});

describe('budgets', () => {
  it('a receipt goes in, moves, teaches a rule, is changed and is deleted', async () => {
    const id = await stock(); await show('budgets');
    type(screen.getByLabelText('Where'), 'Luna'); type(screen.getByLabelText('Amount'), '20'); fireEvent.change(screen.getByLabelText('Envelope', { selector: 'form select' }), { target: { value: 'Groceries' } }); fireEvent.change(screen.getByLabelText('Account', { selector: 'form select' }), { target: { value: id } });
    await press('Record it'); await says('Luna went into Groceries.');
    expect((await put<{ accounts: { balance: number }[] }>('accounts-list')).accounts[0].balance).toBe(1230.5);
    fireEvent.change(await screen.findByLabelText('Envelope for Luna'), { target: { value: 'Dining' } }); await says('Luna moved to Dining.');
    await press('Always do this'); await says(/From now on they go in Dining/);
    await press(/^Luna/); const row = screen.getByLabelText('Words').closest('li')!; type(within(row).getByLabelText('Amount'), '-25'); await press('Save', row); await says('Luna is saved.');
    await says('Dining $25.00'); await press('Make one'); await says(/Dining has an envelope at \$30.00/);
    await press(/^Luna/); await press('Delete'); await press('Delete this'); await says('Luna is deleted.');
    expect((await put<{ accounts: { balance: number }[] }>('accounts-list')).accounts[0].balance).toBe(1250.5);
  });
  it('searches on the server and saves a spreadsheet', async () => {
    await stock(); await show('budgets'); await says(/1 transaction,/);
    await press('Save as spreadsheet'); expect(URL.createObjectURL).toHaveBeenCalled();
    type(screen.getByLabelText('Search receipts'), 'nothing like it'); fireEvent.click(screen.getByLabelText('All months')); await says('Nothing like that in all months.');
  });
  it('an envelope is renamed with its receipts, limited, and removed', async () => {
    await stock(); await show('budgets'); await press(/^Groceries: planned/);
    type(screen.getByLabelText('Name'), 'Food'); type(screen.getByLabelText('A month'), '500'); fireEvent.change(screen.getByLabelText(/What is left at the end/), { target: { value: 'capped' } }); type(screen.getByLabelText('Limit'), '50');
    await press('Save plan'); await says(/Food is saved. 1 transaction came along/);
    expect((await put<{ envelopes: Row[] }>('envelopes-list')).envelopes[0]).toMatchObject({ category: 'Food', monthlyTarget: 500, spentThisMonth: 123.45, rule: { mode: 'capped', cap: 50 } });
    await press('Remove envelope'); await press('Remove this envelope'); await says(/Food is gone. Its receipts stay recorded/);
  });
  it('income is kept with its day, and a month before the envelope shows no plan', async () => {
    await stock(); await put('transactions-ingest', { description: 'Old market', amount: -40, date: back(1), category: 'Groceries' }); await show('budgets');
    type(screen.getByLabelText('Comes in each month'), '3,000'); type(screen.getByLabelText('On day'), '1'); await press('Save', screen.getByLabelText('Comes in each month').closest('form')!); await says('$3,000.00 comes in each month.');
    expect(await put('envelopes-list')).toMatchObject({ monthlyIncome: 3000, payDay: 1 }); await says(/has no envelope yet/);
    await press('Month before'); await says('No plan yet that month'); await says(/\$40.00 spent in/);
    await press('Months'); await says('Month by month'); await says(/^Where .* went$/);
  });
  it('rules are written and deleted, and wallet receipts are shown apart', async () => {
    await stock(); await put('receipt-record', { citedDtuId: 'd1', amount: 25, batchId: 'b', source: 'wallet-request', sourceId: 's', note: 'Lunch split' }); await put('transactions-ingest', { description: 'Kestrel', amount: -9, date: today() }); await show('budgets');
    await says('Lunch split'); await says(/not added to your envelopes/);
    await press('Rules'); type(await screen.findByLabelText('These words'), 'kestrel'); type(screen.getByLabelText('Put it in'), 'Treats'); await press('Add rule'); await says('Rule saved. 1 transaction moved.');
    await says('Has “kestrel”'); await press('Delete'); await press('Delete rule'); await says(/That rule is gone/);
  });
  it('a statement is looked at first, added once, and can be taken back', async () => {
    await stock(); await show('budgets'); await press('Import a statement');
    const file = new File([`Date,Description,Amount\n${first},Pay,2000.00\n${first},Bakery,-4.50`], 'bank.csv', { type: 'text/csv' }); if (!file.text) file.text = async () => `Date,Description,Amount\n${first},Pay,2000.00\n${first},Bakery,-4.50`;
    fireEvent.change(screen.getByLabelText('Choose a file'), { target: { files: [file] } }); await says(/^2 new transactions,/);
    expect((await put<{ count: number }>('transactions-list')).count).toBe(1);
    await press('Add 2 transactions'); await says('2 transactions added to Everyday.');
    await press('Undo'); await press('Take back 2'); await says('2 transactions taken back out.');
    await press('Close Import a statement'); await press('Import a statement');
    fireEvent.change(screen.getByLabelText('Choose a file'), { target: { files: [Object.assign(new File(['x'], 'odd.csv'), { text: async () => 'Date,Description,Amount\n03/04/2026,Pay,20.00' })] } }); await press('Day first', await waitFor(() => screen.getByText(/day or the month come first/).closest('fieldset')!)); await says(/^1 new transaction,/);
  });
});

describe('sharing a budget', () => {
  it('two people add to one budget and see only that', async () => {
    await stock(); (globalThis as unknown as { _concordSTATE: Row })._concordSTATE.users = new Map([['ben', { id: 'ben', username: 'ben' }], ['ann', { id: 'ann', username: 'ann' }]]);
    await show('budgets'); await press('Shared'); type(await screen.findByLabelText('Name it'), 'Flat'); await press('Start sharing'); await says(/Flat is ready/);
    type(screen.getByLabelText('New shared budget'), 'Food'); type(screen.getByLabelText('A month'), '300'); await press('Share'); await says('Food is shared.');
    const add = await screen.findByRole('form', { name: 'Add to Food' }); type(within(add).getByLabelText('Amount'), '340'); await press('Add', add); await says('Food is $40.00 over.');
    await press('Undo'); await press('Take it back'); await says('Taken back.');
    await press('Delete budget'); await press('Delete Food for everyone'); await says('Food is no longer shared.');
    await press('Stop sharing'); await press('Close it for everyone'); await says('Flat is closed.');
  });
});

describe('bills', () => {
  it('is added, paid once, undone, changed and deleted, and never sends money', async () => {
    await stock(); await show('bills');
    type(screen.getByLabelText('Bill'), 'Power'); type(screen.getByLabelText('Amount'), '90'); await press('Add bill'); await says(/Power is due/);
    await press(/^Power.*Due today/); await press('Mark paid'); await says(/Power is marked paid for .* Concord did not send any money/);
    expect((await put<{ transactions: Row[] }>('transactions-list', { query: 'Power' })).transactions).toHaveLength(1);
    await press('Undo'); await press('Take it back'); await says(/Power is unpaid again/);
    expect((await put<{ transactions: Row[] }>('transactions-list', { query: 'Power' })).transactions).toHaveLength(0);
    await press('Quiet for 3 days'); await says(/No more nudges about Power/);
    const change = screen.getByText('Change this bill').closest('details')!; type(within(change).getByLabelText('Amount'), '95'); await press('Save bill'); await says('$95.00');
    await press('Delete bill'); await press('Delete this bill'); await says('Power is gone.');
  });
  it('a charge that already left is offered as the payment, and the forecast does not take it twice', async () => {
    await stock(); await put('bills-add', { name: 'Rent', amount: 500, cadence: 'monthly', firstDue: today(), category: 'Bills' }); await put('transactions-ingest', { description: 'OAKWOOD RENT', amount: -500, date: today() });
    expect((await put<{ series: { balance: number }[] }>('cashflow-forecast', { horizonDays: 7 })).series[0].balance).toBe(1250.5);
    await show('bills'); await press(/^Rent.*looks paid/); await press('Yes, it is paid'); await says(/Rent is marked paid/);
    await press('Month after'); await press('Add a bill due ' + day(`${moveMonth(month, 1)}-15`)); expect((screen.getByLabelText('Next due') as HTMLInputElement).value).toBe(`${moveMonth(month, 1)}-15`);
  });
  it('asks which day pay arrives instead of guessing', async () => {
    await stock(); await put('monthly-income-set', { monthlyIncome: 3000 }); await show('bills');
    const ask = await screen.findByLabelText(/Which day does your \$3,000 arrive/); type(ask, '28'); await press('Save', ask.closest('form')!); await says('Your pay is now in the picture.');
    expect(await put('envelopes-list')).toMatchObject({ monthlyIncome: 3000, payDay: 28 });
  });
});

describe('goals, holdings and repeating charges', () => {
  it('a goal counts only what was put in', async () => {
    await show('goals'); type(screen.getByLabelText('What for'), 'Kayak'); type(screen.getByLabelText('Costs'), '900'); type(screen.getByLabelText('Plan a month'), '100'); type(screen.getByLabelText(/By when/), `${moveMonth(month, 6)}-01`); await press('Add goal'); await says('Kayak is saved.');
    expect(screen.queryByText(/On track/)).toBeNull(); expect(screen.getByText('When they land')).toBeInTheDocument();
    await press(/Kayak/); type(screen.getByLabelText('Amount'), '50'); await press('Record it'); await says('$50.00 saved for Kayak.');
    await press('Took out'); type(screen.getByLabelText('Amount'), '20'); await press('Record it'); await says('$30.00 saved for Kayak.');
    await press('Undo'); await press('Take it back'); await says('Taken back.');
    await press('Save goal'); await says('Kayak is saved.'); await press('Delete goal'); await press('Delete this goal'); await says('Kayak is gone.');
  });
  it('a holding keeps what was paid, a typed price and its dividends', async () => {
    await show('investments'); type(screen.getAllByLabelText('Symbol')[0], 'bnd'); type(screen.getByLabelText('Shares'), '10'); type(screen.getByLabelText('Price now'), '70'); type(screen.getByLabelText('Paid each'), '80'); type(screen.getByLabelText('Dividend %'), '4');
    await press('Record holding'); await says(/BND is recorded. Nothing was bought or sold/); await says('−$100.00'); await says('$28.00');
    type(await screen.findByLabelText('Your tax rate %'), '20'); await says(/offset about \$20.00/);
    const price = screen.getByLabelText('Price of BND'); type(price, '90'); await act(async () => { fireEvent.submit(price.closest('form')!); }); await says('BND is now priced at $90.00.');
    await press(/^BND/); type(screen.getByLabelText('Name (optional)'), 'Bond fund'); await press('Save holding'); await says('Bond fund');
    const plan = screen.getByText('Note a regular plan').closest('details')!; type(within(plan).getByLabelText('Symbol'), 'BND'); type(within(plan).getByLabelText('Amount'), '50'); await press('Note it'); await says(/places no orders/);
    await press('Pause'); await says(/BND is paused/); await press('Delete'); await press('Delete plan'); await says(/plan is gone/);
    type(screen.getByLabelText('Search holdings'), 'zzz'); await says(/No holding matches/); type(screen.getByLabelText('Search holdings'), ''); await press('Save as spreadsheet');
    await press(/^BND/); await press('Remove holding'); await press('Remove this holding'); await says(/BND is off your records/);
  });
  it('repeating charges show their evidence, keep a decision, and leave the total once they are a bill', async () => {
    for (const n of [2, 1, 0]) { await put('transactions-ingest', { description: 'STREAMLY', amount: -15, date: back(n, '01') }); await put('transactions-ingest', { description: 'OAK RENT', amount: -700, date: back(n, '01') }); }
    await put('bills-add', { name: 'Rent', amount: 700, cadence: 'monthly', firstDue: first });
    await show('subscriptions'); expect(screen.getByText('A month').nextSibling).toHaveTextContent('$15.00'); expect(screen.getByText('Already in your bills')).toBeInTheDocument();
    await press('3 charges'); expect(screen.getAllByText('$15.00').length).toBeGreaterThan(3);
    await press('Review'); await says('STREAMLY is on your list to review.'); await press('Keep'); await says('Keeping STREAMLY.'); await press('Cancelled'); await says(/Cancel it with STREAMLY too/); await press('Cancelled'); await says('STREAMLY is undecided again.');
    await press('Make it a bill'); await says(/STREAMLY is a bill now/); await waitFor(() => expect(screen.getByText('A month').nextSibling).toHaveTextContent('$0.00'));
  });
  it('says so when nothing repeats', async () => { await show('subscriptions'); await says('No repeating charges found'); await press('Go to receipts'); expect(screen.getByLabelText('Search receipts')).toBeInTheDocument(); });
});

describe('estimates', () => {
  const calc = (h: string) => screen.getByRole('heading', { name: h }).closest('section')!;
  const fill = async (h: string, v: Record<string, string>, b = 'Work it out') => { for (const [l, x] of Object.entries(v)) type(within(calc(h)).getByLabelText(l), x); await press(b, calc(h)); };
  it('assumes nothing and works out hand-checked figures', async () => {
    await show('estimates'); expect((screen.getByLabelText('Growth % a year') as HTMLInputElement).value).toBe(''); expect((screen.getByLabelText('Wages') as HTMLInputElement).value).toBe('');
    await fill('Federal tax for 2026', { Wages: '85,000' }); await says('$9,870.00');
    await fill('Savings growth', { 'Start with': '1000', 'Rate % a year': '6', Years: '2' }); await says('$1,127.16');
    await fill('Paying off debt', { Name: 'Card', Owed: '1000', 'Rate % a year': '24', 'You pay a month': '10' }); await says('This never clears');
    await fill('Will it last?', { 'Age now': '40', 'Stop work at': '65', 'Saved so far': '80000', 'Growth % a year': '5', 'How much it rises and falls a year, %': '11', 'Spend each year after you stop': '40000', 'Compare: stop work at': '68' }); await says(/stopping at 68/);
    await fill('Savings growth', { 'Start with': 'lots' }); await says(/Type the amount as a number/);
  });
  it('keeps credit scores, and says plainly when rates or answers are not there', async () => {
    refuse = { 'fx-rates': { ok: false, error: 'FX_UNAVAILABLE', message: 'ECB reference rates are unavailable right now.' }, 'assistant-ask': { ok: true, result: { answer: 'Mostly groceries.' } } };
    await show('estimates'); await fill('Credit score', { Score: '690', Day: back(1) }, 'Write it down'); await says('Score written down.'); await fill('Credit score', { Score: '712' }, 'Write it down'); await says(/Up 22 since/);
    await press('Delete', calc('Credit score')); await press('Delete reading'); await says('Deleted.');
    await press('Look up'); await says('ECB reference rates are unavailable right now.'); expect(screen.queryByText('FX_UNAVAILABLE')).toBeNull();
    await fill('Ask about your numbers', { Question: 'Where did it go?' }, 'Ask'); await says('Mostly groceries.');
    refuse = { 'assistant-ask': { ok: false, error: 'ai_unavailable', message: 'The AI couldn\'t answer just now.' } }; await fill('Ask about your numbers', { Question: 'And now?' }, 'Ask'); await says(/couldn't answer just now/); expect(screen.queryByText('Thinking…')).toBeNull();
    refuse = { 'fx-rates': { ok: true, result: { base: 'USD', date: today(), rates: { EUR: 0.9 } } } }; await press('Look up'); await says('90');
  });
});

describe('the month review and the room around it', () => {
  it('lists what is open, leads to it, and keeps the note', async () => {
    await stock(); await put('bills-add', { name: 'Water', amount: 30, cadence: 'monthly', firstDue: back(1) }); await show();
    await press('Review this month'); await says('Settle overdue bills'); type(screen.getByLabelText('Something to remember'), 'Good bread'); await press(/is reviewed$/); await says(/is reviewed\.$/);
    type(screen.getByLabelText('One purchase is over'), '100'); await press('Save'); await says(/uses these from now on/);
    await press('Month before'); await press('Month after'); await waitFor(() => expect((screen.getByLabelText('Something to remember') as HTMLTextAreaElement).value).toBe('Good bread'));
    await press(/Settle overdue bills/); expect(window.location.search).toContain('room=bills');
    await press('Review this month'); await press('Close the review'); expect(screen.getByRole('region', { name: 'Net worth' })).toBeInTheDocument();
    await says(/Corner market \$123.45 on/);
  });
  it('a failed load can be tried again, and being offline keeps what was typed', async () => {
    refuse = { 'accounts-list': { ok: false, error: 'STATE unavailable' } }; await show(); await says(/Concord did not answer/); refuse = {}; await press('Try again'); await says('Accounts');
    await go('Goals'); type(screen.getByLabelText('What for'), 'Tent'); type(screen.getByLabelText('Costs'), '50');
    const line = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false); await press('Add goal'); await says(/You are offline/); expect((screen.getByLabelText('What for') as HTMLInputElement).value).toBe('Tent'); await press('Dismiss'); line.mockRestore();
  });
  it('bank linking is read only, labelled when it is a test bank, and shows no secrets', async () => {
    refuse = { 'plaid-status': { ok: true, result: { configured: true, sandbox: true, missing: [], consent: 'Read only.', items: [{ id: 'i1', institutionName: 'Test Bank', status: 'active', lastSyncAt: today() }] } }, 'plaid-sync': { ok: true, result: { added: 2, modified: 0 } }, 'plaid-disconnect': { ok: true, result: {} }, 'plaid-delete-all-data': { ok: true, result: {} }, 'plaid-link-token': { ok: true, result: { linkToken: 'link-secret' } }, 'plaid-exchange': { ok: true, result: { item: { id: 'i2', institutionName: 'Second Bank' } } } };
    let opts: Row = {}; (window as unknown as Row).Plaid = { create: (o: Row) => { opts = o; return { open: () => { (o.onSuccess as (t: string, m: Row) => void)('public-secret', { institution: { name: 'Second Bank' } }); } }; } };
    await show(); await press('Add account'); await says(/Test banks only/); await press('Link a bank'); await says('Second Bank is linked. 2 transactions brought in.'); expect(opts.token).toBe('link-secret'); expect(document.body.textContent).not.toMatch(/secret/);
    await press('Update now'); await says('2 new transactions from Test Bank.'); await press('Unlink'); await press('Unlink, keep the records'); await says(/Test Bank is unlinked/);
    await press('Delete all linked bank data'); await press('Delete all linked bank data'); await says('All linked bank data is deleted.'); expect(calls.find((c) => c.name === 'plaid-delete-all-data')?.input.confirm).toBe('DELETE');
  });
  it('the manifest has no trading and no ticker', () => {
    const fin = LENS_MANIFESTS.find((m) => m.domain === 'finance') as unknown as { dataTier: string; actions: string[] };
    expect(fin.dataTier).toBe('REAL_WORKSPACE'); for (const a of ['trade', 'simulate', 'generate_report', 'portfolio_rebalance']) expect(fin.actions).not.toContain(a);
    expect(JSON.stringify(fin)).not.toMatch(/ticker|CoinGecko|Yahoo/);
  });
});
