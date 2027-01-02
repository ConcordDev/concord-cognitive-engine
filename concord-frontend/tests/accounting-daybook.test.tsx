/** The Day Book against its real server actions: what a person presses is what the book holds. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { render } from './render-with-queries';

type Handler = (ctx: unknown, artifact: unknown, params: unknown) => unknown;
const actions = vi.hoisted(() => new Map<string, unknown>());
const down = vi.hoisted(() => ({ on: false }));
vi.mock('../../server/lib/ssrf-guard.js', () => ({ validateSafeFetchUrl: async (url: string) => ({ ok: true, url: new URL(url) }), fetchWithPinnedIp: async () => { throw new Error('this test must not reach the network'); } }));
// Money is off in Accounting, and this job has no payments package.
vi.mock('../../server/lib/stripe.js', () => ({ stripeSecretKey: () => '', payeeConnectedAccount: () => null, destinationChargeFields: () => ({}), PAYEE_NOT_CONNECTED: 'payee_not_connected', PAYEE_NOT_CONNECTED_MESSAGE: 'Not connected.' }));
vi.mock('next/font/google', () => { const f = () => ({ variable: 'f' }); return { Zilla_Slab: f, Commissioner: f, Inconsolata: f }; });
vi.mock('@/components/accounting/BooksSection', () => ({ BooksSection: () => <div>older tools</div> }));
vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (d: string, n: string, input: unknown) => {
    if (down.on) throw new Error('No connection.');
    const r = await (actions.get(`${d}.${n}`) as Handler)({ actor: { userId: 'u1' } }, null, input) as { ok: boolean; result?: unknown; error?: string };
    return { data: JSON.parse(JSON.stringify(r)) };
  }),
}));

// @ts-expect-error the server domains are plain JavaScript
import registerAccounting from '../../server/domains/accounting.js';
import DayBook, { type DayBookRoom } from '@/components/accounting/DayBook';
import { today } from '@/components/accounting/book/kit';

const call = async (n: string, input: unknown = {}) => { const r = await (actions.get(`accounting.${n}`) as Handler)({ actor: { userId: 'u1' } }, null, input) as { ok: boolean; result: Record<string, never>; error?: string }; if (!r.ok) throw new Error(r.error); return r.result as Record<string, any>; }; // eslint-disable-line @typescript-eslint/no-explicit-any
const g = globalThis as Record<string, unknown>;
beforeEach(() => {
  down.on = false; actions.clear();
  g._concordSTATE = { dtus: new Map() }; g._concordSaveStateDebounced = () => {};
  registerAccounting((d: string, n: string, f: unknown) => actions.set(`${d}.${n}`, f));
});

const press = (name: string | RegExp, i = 0) => fireEvent.click(screen.getAllByRole('button', { name })[i]);
const fill = (label: string | RegExp, value: string) => fireEvent.change(screen.getAllByLabelText(label)[0], { target: { value } });
const choose = (name: string | RegExp, value: string) => fireEvent.change(screen.getAllByRole('combobox', { name })[0], { target: { value } });
const said = (t: RegExp) => screen.findByText(t);
async function open(room: DayBookRoom) {
  const move = vi.fn();
  const view = render(<DayBook room={room} onRoomChange={move} onWorkbench={vi.fn()} />);
  await screen.findByRole('navigation', { name: 'Accounting rooms' });
  return { ...view, move };
}
const book = async () => (await call('daybook-overview')).entries as { number: string; memo: string; totalDebit: number; reversedBy?: string; source: string }[];

describe('Accounting Day Book', () => {
  it('opens on Entries with one button per page, and nothing that pays, files or checks out', async () => {
    const { move } = await open('entries');
    for (const n of ['Entries', /^Invoices and bills/, /^Reconcile/, 'Reports', 'Tax pack', 'Books', 'More tools']) expect(screen.getAllByRole('button', { name: n })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Entries' })).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByRole('button', { name: /pay now|checkout|file taxes|submit return/i })).toBeNull();
    expect(screen.getByText(/The book is empty/)).toBeInTheDocument();
    press('Reports'); expect(move).toHaveBeenCalledWith('reports');
  });

  it('offers only spending accounts for money out, never the cash it comes from or equity', async () => {
    await open('entries');
    const spent = screen.getByLabelText('What was it spent on?') as HTMLSelectElement;
    const from = (screen.getByLabelText('Where did it come from?') as HTMLSelectElement).value;
    const offered = [...spent.querySelectorAll('optgroup')].map((g) => g.getAttribute('label'));
    expect(offered).not.toContain('Your stake');
    expect(offered).toContain('Running costs');
    if (from) expect([...spent.options].map((o) => o.value)).not.toContain(from);
    expect([...spent.options].map((o) => o.value)).toContain('acct_6000');
  });

  it('writes money out, undoes it with a reason, and keeps both', async () => {
    await open('entries');
    expect(screen.getByRole('button', { name: 'Post entry' })).toBeDisabled();
    fill('What was it?', 'Glue'); fill('Amount', '12.34'); choose('What was it spent on?', 'acct_6000');
    press('Post entry');
    await said(/JE-00001 is in the book: 12\.34/);
    press('Undo'); fill('Why is it wrong?', 'Wrong shop'); press('Undo entry');
    await said(/JE-00001 is undone by JE-00002/);
    const entries = await book();
    expect(entries).toHaveLength(2);
    expect(entries.find((e) => e.number === 'JE-00001')?.reversedBy).toBeTruthy();
  });

  it('will not post debits and credits that do not match', async () => {
    await open('entries');
    press('Debits and credits'); fill('What was it?', 'Bench vice');
    choose('Account 1', 'acct_1500'); fill('Debit 1', '100'); choose('Account 2', 'acct_1000'); fill('Credit 2', '90');
    expect(screen.getByText('Out by 10.00')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Post entry' })).toBeDisabled();
    press('Add an account'); press('Remove account 3'); fill('Credit 2', '100');
    press('Post entry');
    await said(/JE-00001 is in the book/);
  });

  it('searches the whole book', async () => {
    for (const memo of ['Oak', 'Paint']) await call('je-post', { date: today(), memo, lines: [{ accountId: 'acct_6000', debit: 5, credit: 0 }, { accountId: 'acct_1000', debit: 0, credit: 5 }] });
    await open('entries');
    fill('Search entries', 'oak');
    await waitFor(() => expect(screen.queryByText('Paint')).toBeNull());
    expect(screen.getByText('Oak')).toBeInTheDocument();
  });

  it('makes a taxed invoice, takes part of it, then the rest', async () => {
    await call('book-settings-set', { bookName: 'Harbor', currency: 'USD', details: '1 Quay St' });
    await call('tax-code-create', { name: 'VAT', rate: 20 });
    await open('owed');
    press('New invoice'); fill('Customer', 'M. Okafor'); fill('Item 1', 'Table'); fill('Price each 1', '800');
    press('Add an item'); fill('Item 2', 'Chairs'); fill('Quantity 2', '4'); fill('Price each 2', '100');
    const tax = screen.getByRole('combobox', { name: 'Tax' }) as HTMLSelectElement;
    fireEvent.change(tax, { target: { value: tax.options[1].value } });
    press('Make invoice');
    await said(/for \$1,440\.00 is in the book/);
    press(/^Open INV/);
    const paper = screen.getByRole('dialog');
    for (const t of ['Harbor', 'Table', 'VAT 20% on $1,200.00', 'To pay']) expect(within(paper).getByText(t)).toBeInTheDocument();
    fireEvent.click(within(paper).getByRole('button', { name: 'Close' }));
    press('Money received'); fill(/^Amount, or blank/, '440'); press('Record it');
    await said(/\$440\.00 of \$1,440\.00 received/);
    expect(screen.queryByRole('button', { name: 'Void' })).toBeNull();
    press('Money received'); press('Record it');
    await said(/is paid in full/);
    press('Credit'); fill(/^Amount, or blank/, '120'); press('Credit customer');
    await said(/Credit note for/);
    expect((await call('balance-sheet-compute')).balanced).toBe(true);
  });

  it('opens the bill a link names, with the way to send it on', async () => {
    const { bill } = await call('bills-create', { vendorName: 'City Power', total: 80, expenseAccountId: 'acct_6200' });
    await call('bills-create', { vendorName: 'Northside', total: 40, expenseAccountId: 'acct_6000' });
    render(<DayBook room="owed" bill={bill.id} onRoomChange={vi.fn()} onWorkbench={vi.fn()} />);
    const send = await screen.findByRole('button', { name: `Send ${bill.number} to another app` });
    expect(send).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getAllByRole('button', { name: /^Send .* to another app$/ }).map((b) => b.getAttribute('aria-expanded')).sort()).toEqual(['false', 'true']);
    fireEvent.click(send);
    expect(send).toHaveAttribute('aria-expanded', 'false');
  });

  it('writes down a bill from a new supplier, pays it, and removing it undoes both', async () => {
    await open('owed');
    press('New bill'); fill('Who is it from?', 'Northside'); choose('What is it for?', 'acct_6000'); fill('Amount', '300'); press('Add bill');
    await said(/for 300\.00 is in the book/);
    press('Mark paid'); await said(/marked paid from Cash/);
    press('Remove'); fill('Type yes to remove', 'no'); press('Remove bill'); await said(/Nothing was removed/);
    press('Remove'); fill('Type yes to remove', 'yes'); press('Remove bill'); await said(/What it posted is undone/);
    expect((await call('daybook-overview')).front).toMatchObject({ youOwe: 0, cash: 0, profitYear: 0 });
  });

  it('brings in a pasted statement; a match and a posting wait for the person', async () => {
    await call('je-post', { date: today(), memo: 'Deposit', lines: [{ accountId: 'acct_1000', debit: 75, credit: 0 }, { accountId: 'acct_4000', debit: 0, credit: 75 }] });
    await open('reconcile');
    fill('Or paste the rows', `Date,Description,Amount\n${today()},SALE,75\n${today()},PARKING,-18`);
    press('Bring in 2 lines'); await said(/2 bank lines brought in/);
    expect((await call('daybook-overview')).reconcile.matched).toBe(0);
    press('Match SALE'); await said(/matches the bank/);
    choose('What was PARKING?', 'acct_6000'); press('Post 1'); await said(/1 line is in the book/);
    press(/^Settled/); press('Undo'); await said(/back to sort/);
    press('Unmatch'); await said(/The entry is untouched/);
    press(/^To sort/); press('Fill in guesses'); await said(/Filled in a guess|Nothing to go on yet/);
    fill('What the bank calls it', 'FEE'); fill('Amount (minus if out)', '-2.5'); press('Add line'); await said(/Bank line added/);
  });

  it('adds up profit and loss and the balance sheet, and changes period', async () => {
    await call('je-post', { date: today(), memo: 'Sale', lines: [{ accountId: 'acct_1000', debit: 200, credit: 0 }, { accountId: 'acct_4000', debit: 0, credit: 200 }] });
    await open('reports');
    expect(within(screen.getByRole('row', { name: /^Profit 200/ })).getByText('200.00')).toBeInTheDocument();
    expect(screen.getByText(/^Balanced\./)).toBeInTheDocument();
    press('Last year');
    await said(/No income in this period/);
  });

  it('ticks off the tax pack and keeps a note, without filing anything', async () => {
    await open('taxpack');
    expect(screen.getByText(/does not file anything/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: /^Receipts/ })); await said(/Receipts: marked ready/);
    press('Add note', 4); fill('Where is it kept?', 'Blue folder'); press('Save note'); await said(/Your note: Blue folder/);
    fill('Name', 'VAT'); fill('Rate %', '20'); press('Add rate'); await said(/VAT at 20% can go on invoices/);
    press('Remove VAT'); await said(/VAT is removed/);
  });

  it('adds and puts away accounts, saves the business, and closes a month', async () => {
    const { move } = await open('books');
    fill('New account', 'Van fuel'); fill('Number', '6400'); press('Add account'); await said(/Van fuel is in your accounts/);
    press('Put away Van fuel'); await said(/Van fuel is put away/);
    fill('Name', 'Harbor'); fill('Currency', 'usd'); press('Save'); await screen.findByRole('heading', { name: 'Harbor' });
    expect(screen.getAllByText('$0.00').length).toBeGreaterThan(3);
    fill('Close through', '2026-06-30'); press('Close'); await said(/books are closed through/);
    await expect(call('je-post', { date: '2026-06-01', memo: 'late', lines: [{ accountId: 'acct_6000', debit: 5, credit: 0 }, { accountId: 'acct_1000', debit: 0, credit: 5 }] })).rejects.toThrow(/closed/);
    press('Reopen'); fill('Why reopen it?', 'Late receipt'); press('Reopen'); await said(/is open again/);
    press('Cash'); expect(move).toHaveBeenCalledWith('entries');
  });

  it('brings in Finance and Trades work once', async () => {
    const S = g._concordSTATE as Record<string, unknown>;
    S.financeLens = { ledger: new Map([['u1', [{ id: 't1', date: today(), description: 'Paint', amount: -40, category: 'supplies' }]]]) };
    S.tradesLens = { invoices: new Map([['u1', [{ id: 'i1', number: 'INV-1', customerName: 'Dana', subtotal: 900, tax: 90, total: 990, amountPaid: 300, status: 'partial', createdAt: `${today()}T00:00:00Z`, payments: [{ amount: 300, at: `${today()}T00:00:00Z` }] }]]]) };
    await open('books');
    press('Finance (1)'); await screen.findByRole('combobox', { name: /^supplies/ });
    choose(/^supplies/, 'acct_6000'); press('Bring in 1'); await said(/1 from Finance is in the book/);
    press('Trades (1)'); await said(/invoice for 990\.00, 300\.00 received/);
    press('Bring in 1'); await said(/Nothing is waiting now/);
    expect((await call('daybook-overview')).front).toMatchObject({ cash: 260 });
  });

  it('says so when the book will not open, and opens on another try', async () => {
    down.on = true;
    render(<DayBook />);
    await said(/The book would not open/);
    down.on = false;
    await act(async () => press('Try again'));
    await screen.findByRole('navigation', { name: 'Accounting rooms' });
  });
});
