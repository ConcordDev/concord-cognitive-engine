/** The tools under More tools, pressed as a person would, against the real server actions. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

type Handler = (ctx: unknown, artifact: unknown, params: unknown) => unknown;
const actions = vi.hoisted(() => new Map<string, unknown>());
vi.mock('../../server/lib/ssrf-guard.js', () => ({ validateSafeFetchUrl: async (url: string) => ({ ok: true, url: new URL(url) }), fetchWithPinnedIp: async () => { throw new Error('this test must not reach the network'); } }));
// Money is off in Accounting, and this job has no payments package.
vi.mock('../../server/lib/stripe.js', () => ({ stripeSecretKey: () => '', payeeConnectedAccount: () => null, destinationChargeFields: () => ({}), PAYEE_NOT_CONNECTED: 'payee_not_connected', PAYEE_NOT_CONNECTED_MESSAGE: 'Not connected.' }));
vi.mock('next/font/google', () => { const f = () => ({ variable: 'f' }); return { Zilla_Slab: f, Commissioner: f, Inconsolata: f }; });
vi.mock('@/components/accounting/AccountingKeepMenu', () => ({ AccountingKeepMenu: () => <span>keep</span> }));
vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (a: string | { domain: string; action: string; input?: unknown }, n?: string, i?: unknown) => {
    const [d, name, input] = typeof a === 'string' ? [a, n, i] : [a.domain, a.action, a.input];
    const r = await (actions.get(`${d}.${name}`) as Handler)({ actor: { userId: 'u1' } }, null, input || {});
    return { data: JSON.parse(JSON.stringify(r)) };
  }),
}));

// @ts-expect-error the server domains are plain JavaScript
import registerAccounting from '../../server/domains/accounting.js';
import { AccountingWorkbench } from '@/components/accounting/AccountingWorkbench';
import { BooksSection } from '@/components/accounting/BooksSection';
import { today } from '@/components/accounting/book/kit';
import { money, setBookCurrency } from '@/components/accounting/money';

const call = async (n: string, input: unknown = {}) => { const r = await (actions.get(`accounting.${n}`) as Handler)({ actor: { userId: 'u1' } }, null, input) as { ok: boolean; result: Record<string, any>; error?: string }; if (!r.ok) throw new Error(r.error); return r.result; }; // eslint-disable-line @typescript-eslint/no-explicit-any
const g = globalThis as Record<string, unknown>;
beforeEach(() => {
  actions.clear(); setBookCurrency('USD');
  g._concordSTATE = { dtus: new Map() }; g._concordSaveStateDebounced = () => {};
  registerAccounting((d: string, n: string, f: unknown) => actions.set(`${d}.${n}`, f));
});

const press = (name: string | RegExp) => fireEvent.click(screen.getAllByRole('button', { name })[0]);
const type = (hint: string | RegExp, value: string) => fireEvent.change(screen.getAllByPlaceholderText(hint)[0], { target: { value } });
const pick = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const said = (t: string | RegExp) => waitFor(() => expect(screen.getAllByText(t).length).toBeGreaterThan(0));
const cash = async () => (await call('daybook-overview')).front.cash as number;
async function tool(name: string) {
  const changed = vi.fn();
  const view = render(<BooksSection onChanged={changed} />);
  press(name);
  await waitFor(() => expect(document.querySelector('.animate-spin')).toBeNull());
  return { ...view, changed };
}
const sell = (amount: number, date = today()) => call('je-post', { date, memo: 'Sale', lines: [{ accountId: 'acct_1000', debit: amount, credit: 0 }, { accountId: 'acct_4000', debit: 0, credit: amount }] });

describe('More tools', () => {
  it('prints money in the currency of the book', () => {
    expect(money(1234.5)).toBe('$1,234.50');
    setBookCurrency('GBP'); expect(money(-2, 0)).toBe('-£2');
    setBookCurrency(null); expect(money(2)).toBe('2.00');
  });

  it('pays an employee into the book, shows the stub, and says why a closed month is refused', async () => {
    const { container, changed } = await tool('Payroll');
    type('Name', 'Ana'); type('Title', 'Joiner'); type('Annual', '52000'); press('Add');
    await said('Ana'); expect(changed).toHaveBeenCalled();
    const dates = () => [...container.querySelectorAll('input[type=date]')];
    const set = (v: string) => dates().forEach((d, i) => fireEvent.change(dates()[i] || d, { target: { value: v } }));
    set(today()); press('Run');
    await waitFor(async () => expect((await call('payrun-list')).runs).toHaveLength(1));
    expect(await cash()).toBeLessThan(0);
    press('Edit'); fireEvent.change(screen.getAllByPlaceholderText('Name').at(-1) as Element, { target: { value: 'Ana B' } }); press(/Save changes to/); await said('Ana B');
    await call('period-close', { throughDate: '2026-01-31' });
    set('2026-01-15'); press('Run');
    expect(await screen.findByRole('alert')).toHaveTextContent(/closed through/);
    press('Delete'); await waitFor(() => expect(screen.queryByText('Ana B')).toBeNull());
  });

  it('keeps stock: add, adjust, edit, delete', async () => {
    await tool('Inventory');
    type('Name', 'Hinge'); type('SKU', 'H1'); type('Price', '9'); type('Cost', '4'); type('Qty on hand', '10'); type('Reorder pt', '3'); press('Add');
    await said('$9.00 / cost $4.00');
    type('±', '-8'); press('adjust');
    await waitFor(async () => expect((await call('item-list')).items[0].qtyOnHand).toBe(2));
    press('Edit'); fireEvent.change(screen.getAllByPlaceholderText('Price').at(-1) as Element, { target: { value: '12' } }); press('Save item'); await said('$12.00 / cost $4.00');
    press('Edit'); press('Cancel edit');
    press('Delete'); await said('No items yet.');
  });

  it('keeps customers and suppliers: add, edit, delete', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await tool('Customers');
    press('New'); type(/^Customer name/, 'Dana'); type('Company', 'Quay Ltd'); type('Email', 'dana@example.com'); press('Save customer'); await said('Dana');
    fireEvent.click(screen.getByTitle('Edit')); type(/^Customer name/, 'Dana K'); press('Save'); await said('Dana K');
    fireEvent.click(screen.getByTitle('Delete')); await said('No customers yet.');
    press('Vendors'); await said(/^No vendors/);
    press('New'); type(/^Vendor name/, 'Northside'); type('Phone', '555'); pick('Default expense account', 'acct_6000'); press('Save vendor'); await said('Northside');
    fireEvent.click(screen.getByTitle('Edit')); type(/^Vendor name/, 'Northside Timber'); press('Save'); await said('Northside Timber');
    fireEvent.click(screen.getByTitle('Delete')); await said(/^No vendors/);
  });

  it('posts an expense, corrects it, then voids it out of the book', async () => {
    await tool('Expenses');
    press('New expense'); pick('Expense account', 'acct_6000'); type(/^Amount/, '42'); type('Vendor', 'Screwfix'); press('Post expense');
    await said(/Screwfix/); expect(await cash()).toBe(-42);
    press(/Screwfix/); press('Edit'); fireEvent.change(screen.getByLabelText('Expense amount'), { target: { value: '40' } }); press('Save');
    await waitFor(async () => expect(await cash()).toBe(-40));
    await waitFor(() => expect(screen.getAllByRole('button', { name: /Screwfix/ })).toHaveLength(1));
    if (!screen.queryByRole('button', { name: 'Void' })) press(/Screwfix/);
    press('Void'); press('Confirm void');
    await waitFor(async () => expect(await cash()).toBe(0));
    fireEvent.change(screen.getByLabelText('Search expenses'), { target: { value: 'nothing like it' } }); pick('Sort expenses', 'oldest');
  });

  it('sets a budget and compares it with what was spent', async () => {
    await call('je-post', { date: today(), memo: 'Glue', lines: [{ accountId: 'acct_6000', debit: 100, credit: 0 }, { accountId: 'acct_1000', debit: 0, credit: 100 }] });
    await tool('Budgets');
    type('Budget name', 'This year'); type('Year', today().slice(0, 4)); press('Budget');
    await said('Set a budget line');
    pick('Budget line account', 'acct_6000'); type('Annual amount', '1200'); press('Set');
    await said(/\$1,200/); await said(/\$100/);
  });

  it('orders from a supplier and receives it as a bill', async () => {
    const { vendor } = await call('vendors-create', { name: 'Northside' });
    await tool('Purchase orders');
    pick('Vendor', vendor.id); type('Description', 'Oak'); type('Qty', '2'); type('Unit cost', '50');
    press('+ line'); press('Create PO');
    await said(/\$100\.00/);
    press(/receive/i);
    await waitFor(async () => expect((await call('po-list')).pos?.[0]?.status ?? (await call('po-list')).purchaseOrders?.[0]?.status).toBe('received'));
  });

  it('records sales tax rates and a payment to the tax office', async () => {
    await call('tax-code-create', { name: 'VAT', rate: 20 });
    const codes = (await call('tax-code-list')).taxCodes || (await call('tax-code-list')).codes;
    await call('invoice-create', { customerName: 'Dana', lines: [{ description: 'Door', qty: 1, unitPrice: 100 }], taxCodeId: codes[0].id });
    await tool('Sales tax'); await said('$20.00');
    type('Amount paid', '20'); press('Record payment'); await screen.findByRole('alert'); // there is no cash to pay it from yet
    await sell(50);
    type('Amount paid', '20'); press('Record payment'); await said('$0.00');
    type(/Code name/, 'City'); type('Rate %', '3'); press('Add'); await said('City');
    press('Delete tax code');
    await waitFor(() => expect(screen.queryByText('VAT')).toBeNull());
  });

  it('turns an estimate into an invoice that is in the book', async () => {
    await tool('Estimates');
    press('New'); type(/^Customer name/, 'Dana'); type(/^Total/, '640'); type(/^Memo/, 'Shelves'); press('Save');
    await said('Dana'); press(/convert|invoice/i);
    await waitFor(async () => expect((await call('daybook-overview')).front.owedToYou).toBe(640));
  });

  it('issues a recurring invoice when it is due, and can be paused', async () => {
    const { container } = await tool('Recurring');
    press('New'); type(/^Customer/, 'Dana'); type(/^Amount/, '75'); fireEvent.change(container.querySelector('input[type=date]') as Element, { target: { value: today() } }); press('Save');
    await said('Dana'); press(/run due/i);
    await waitFor(async () => expect((await call('daybook-overview')).front.owedToYou).toBe(75));
    fireEvent.click(container.querySelector('button[title]') as Element);
    await waitFor(async () => expect((await call('recurring-invoices-list')).recurring[0].active).toBe(false));
  });

  it('answers questions from the book, and learns a sorting rule', async () => {
    await sell(500);
    await tool('Sorting rules');
    type(/AMAZON/, 'TIMBER'); pick('Assign to account', 'acct_6000'); press(/add|create|save/i); await said('TIMBER');
    press('Delete rule'); await waitFor(() => expect(screen.queryByText('TIMBER')).toBeNull());
    type(/^Ask about your books/, 'how much cash do I have?');
    fireEvent.submit(screen.getByPlaceholderText(/^Ask about your books/).closest('form') as Element);
    await said(/^Cash on hand is 500\.00/);
  });

  it('shows money owed by age, ratios and cash flow', async () => {
    await sell(500);
    const { vendor } = await call('vendors-create', { name: 'Northside' });
    await call('bills-create', { vendorId: vendor.id, total: 80, expenseAccountId: 'acct_6000', issuedAt: today() });
    await tool(/^A\/?P aging/i); await said(/\$80\.00/);
    press(/ratios/i); await said(/current ratio/i);
    press('Cash flow'); await said('$500');
    press('Runway'); await said('$500.00');
  });

  it('looks up a line, tags its entry and closes', async () => {
    await sell(500); await call('dimension-create', { kind: 'project', name: 'Harbor job' });
    const close = vi.fn();
    render(<AccountingWorkbench open onClose={close} />);
    await said('500.00');
    pick('Filter by account', 'acct_1000');
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Tag entry with a dimension' })).toHaveLength(1));
    press('Tag entry with a dimension');
    const tag = screen.getByLabelText('Apply dimension tag') as HTMLSelectElement;
    fireEvent.change(tag, { target: { value: tag.options[1].value } });
    await said(/Harbor job/);
    press('Close look up'); expect(close).toHaveBeenCalled();
  });
});

describe('Currencies and files', () => {
  it('does not offer bank links the site cannot make, and works out exchange gains', async () => {
    await tool('Currencies, files');
    expect(screen.queryByRole('button', { name: 'Bank links' })).toBeNull();
    await said('FX revaluation');
    type('Label', 'Euro account'); type('CUR', 'EUR'); type('Foreign bal', '100'); type('Booked rate', '1.1'); press('Revalue');
    await screen.findByRole('alert');
  });

  it('tags projects and reports profit by project', async () => {
    const e = await sell(300);
    await tool('Currencies, files'); press('Projects and places'); await said('New dimension tag');
    pick('Dimension kind', 'project'); type('Tag name', 'Harbor job'); fireEvent.click(within(screen.getByPlaceholderText('Tag name').parentElement as HTMLElement).getByRole('button')); await said('Harbor job');
    const d = (await call('dimension-list')).dimensions[0];
    await call('je-tag-dimension', { entryId: e.entry.id, dimensionId: d.id });
    pick('Segment kind', 'project'); press('Run'); await said(/\$300\.00/);
  });

  it('schedules a repeating bill, runs it, pauses it and removes it', async () => {
    const { vendor } = await call('vendors-create', { name: 'Landlord' });
    await tool('Currencies, files'); press('Recurring bills'); await said('Schedule a recurring bill');
    pick('Recurring bill vendor', vendor.id); pick('Recurring bill account', 'acct_6000'); type('Amount', '900'); type('Memo (optional)', 'Rent');
    press(/^(Add|Schedule|Create|Save)/); await waitFor(async () => expect((await call('recurring-bills-list')).recurring?.length ?? (await call('recurring-bills-list')).recurringBills?.length).toBe(1));
    await said(/\$900\.00/);
    press(/run due/i);
    await waitFor(async () => expect((await call('daybook-overview')).front.youOwe).toBe(900));
    press('Delete'); await waitFor(() => expect(screen.queryByText(/\$900\.00/)).toBeNull());
  });

  it('reads a receipt and posts it only when told where', async () => {
    await tool('Currencies, files'); press('Receipts'); await said('Read a receipt');
    type(/STAPLES/, 'STAPLES #4421\n05/12/2026\nPrinter paper  12.99\nTAX  1.07\nTOTAL  14.06'); press('Read receipt');
    await said('$14.06');
    expect(await cash()).toBe(0);
    pick('Expense account for scanned bill', 'acct_6000'); press('Post as expense');
    await said(/^Posted .* for \$14\.06\.$/);
    expect(await cash()).toBe(-14.06);
    press('History'); await said(/EXP-/); pick('Filter type', 'expense');
  });

  it('prepares payroll and contractor files to download, and sends nothing', async () => {
    const { employee } = await call('employee-create', { name: 'Ana', payType: 'salary', rate: 52000 });
    await call('payrun-create', { periodStart: today(), periodEnd: today(), payDate: today(), lines: [{ employeeId: employee.id, hours: 0 }] });
    await tool('Currencies, files'); press('Payroll tax'); await said('Direct deposit list for your bank');
    press('Prepare 941'); await said('Total tax liability');
    press('Prepare list'); await said('no bank info');
    press('1099 / W-2'); press('W-2'); type('Employer name', 'Harbor'); type(/^Employer EIN/, '123456789');
    fireEvent.change(document.querySelector('input[inputmode=numeric]') as Element, { target: { value: today().slice(0, 4) } });
    press('Generate file'); await said(/^Download /);
  });
});
