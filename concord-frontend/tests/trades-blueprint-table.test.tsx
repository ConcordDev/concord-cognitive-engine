// The Blueprint Table: the step, the stamp and the one next thing to do all
// come from saved records; every quoted line gets its own pin; a refusal is
// said and nothing typed is lost.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { render } from './render-with-queries';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: vi.fn() }));
vi.mock('next/dynamic', () => ({ default: () => function Panel() { return <div>tool panel</div>; } }));

import BlueprintTable from '@/components/trades/BlueprintTable';
import { stageOf, workOf, type Invoice, type Job, type Quote } from '@/components/trades/table/work';

type Rec = Record<string, unknown>;
const lines = [{ desc: 'Tiles', qty: 1, unitPrice: 840, source: 'Marketplace' }, { desc: 'Worktop', qty: 2, unitPrice: 625 }, { desc: 'Lights', qty: 1, unitPrice: 420 }];
const quote = (o: Rec = {}) => ({ id: 'q1', customerId: 'c1', title: 'Kitchen refresh', description: '', status: 'draft', lineItems: lines, subtotal: 2510, taxRate: 0, tax: 0, total: 2510, ...o });
const job = (o: Rec = {}) => ({ id: 'j1', number: 'JOB-00001', customerName: 'Rivera', description: 'Kitchen refresh', status: 'unassigned', scheduledFor: null, assignedTech: null, quoteId: 'q1', quotedTotal: 2510, ...o });
const accepted = quote({ status: 'accepted', jobId: 'j1' });

let db: { quotes: Rec[]; jobs: Rec[]; invoices: Rec[]; technicians: Rec[]; items: Rec[]; customers: Rec[] };
let replies: Record<string, unknown>;
const ok = (result: unknown) => ({ data: { ok: true, result } });
const no = (message: string) => ({ data: { ok: false, message } });
const calls = (action: string) => lensRun.mock.calls.filter(([c]) => c.action === action).map(([c]) => c.input);
beforeEach(() => {
  db = { quotes: [], jobs: [], invoices: [], technicians: [{ id: 't1', name: 'Dana' }], items: [], customers: [{ id: 'c1', name: 'Rivera' }] };
  replies = {};
  window.history.replaceState(null, '', '/lenses/trades');
  lensRun.mockReset();
  lensRun.mockImplementation(async ({ action, input }: { action: string; input: Rec }) => {
    if (replies[action]) return replies[action];
    if (action === 'quotes-list') return ok({ quotes: db.quotes });
    if (action === 'job-list') return ok({ jobs: db.jobs });
    if (action === 'invoices-list') return ok({ invoices: db.invoices });
    if (action === 'customer-list') return ok({ customers: db.customers });
    if (action === 'technicians-list') return ok({ technicians: db.technicians });
    if (action === 'pricebook-list') return ok({ items: db.items });
    if (action === 'thread') return ok({ thread: { ref: input.ref, title: 'Work', who: '', nodes: [], steps: [], others: [], disagree: [], next: null, undo: null } });
    if (action === 'quotes-send') db.quotes = [quote({ status: 'sent' })];
    if (action === 'quotes-accept') { db.quotes = [accepted]; db.jobs = [job()]; }
    if (action === 'job-update-status') db.jobs = [{ ...db.jobs[0], status: input.status }];
    if (action === 'schedule-set') db.jobs = [{ ...db.jobs[0], scheduledFor: `${input.date}T09:00`, assignedTech: input.tech }];
    if (action === 'quotes-create' || action === 'quotes-update') { db.quotes = [quote({ ...input, id: 'q1' })]; return ok({ quote: db.quotes[0] }); }
    if (action === 'customer-upsert') { db.customers.push({ id: 'c2', name: input.name }); return ok({ customer: { id: 'c2', name: input.name } }); }
    if (action === 'technicians-add') { db.technicians.push({ id: 't2', name: input.name }); return ok({ technician: { id: 't2', name: input.name } }); }
    return ok({});
  });
});
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const step = () => within(screen.getByRole('region', { name: 'Where this job is' })).getAllByRole('listitem').find((l) => l.getAttribute('aria-current') === 'step')?.textContent;

describe('where a job is', () => {
  it('reads the step from the saved records', () => {
    const at = (q: Rec | null, j: Rec | null, i: Rec | null = null) => stageOf({ quote: q as unknown as Quote, job: j as unknown as Job, invoice: i as unknown as Invoice });
    expect(at(quote(), null)).toBe(1);
    expect(at(quote({ status: 'sent' }), null)).toBe(2);
    expect(at(accepted, job())).toBe(3);
    expect(at(accepted, job({ scheduledFor: '2026-12-23T09:00' }))).toBe(4);
    expect(at(accepted, job({ status: 'on-site' }))).toBe(4);
    expect(at(accepted, job({ status: 'completed' }))).toBe(5);
    expect(at(accepted, job({ status: 'invoiced' }), { id: 'i1' })).toBe(5);
  });
  it('keeps a quote and its job as one piece of work, newest first, and a loose job as its own', () => {
    const list = workOf([quote({ id: 'q0' }), accepted] as unknown as Quote[], [job(), job({ id: 'j2', quoteId: undefined })] as unknown as Job[], []);
    expect(list.map((w) => [w.id, w.job?.id])).toEqual([['q1', 'j1'], ['q0', undefined], ['j2', 'j2']]);
  });
});

describe('Blueprint Table', () => {
  it('walks a quote from draft to booked, one next step at a time, and stamps it only once accepted', async () => {
    db.quotes = [quote()];
    render(<BlueprintTable />);
    expect(await screen.findByRole('button', { name: 'Pin 1: Tiles' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Pin \d/ }).map((b) => b.textContent)).toEqual(['1', '2', '3']);
    expect(screen.getByText(/Sample drawing, not this job/)).toBeInTheDocument();
    expect(screen.getByText(/Concord doesn’t deliver it/)).toBeInTheDocument();
    expect(step()).toContain('Quote');
    press('Mark as sent');
    fireEvent.click(await screen.findByRole('button', { name: 'Customer said yes' }));
    expect(screen.queryByRole('img', { name: 'Approved by the customer' })).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Book the job' }));
    expect(step()).toContain('Schedule');
    expect(window.location.search).toBe('?room=schedule');
    fireEvent.change(screen.getByLabelText('Day'), { target: { value: '2027-01-04' } });
    fireEvent.change(screen.getByLabelText('Who'), { target: { value: 'Dana' } });
    press('Book it');
    expect(await screen.findByRole('button', { name: 'Start work' })).toBeInTheDocument();
    expect(calls('schedule-set')).toEqual([{ jobId: 'j1', date: '2027-01-04', slot: 9, tech: 'Dana' }]);
    press('Quote');
    expect(screen.getByRole('img', { name: 'Approved by the customer' })).toBeInTheDocument();
  });

  it('a job that will not go ahead can be cancelled after a confirm, and leaves the schedule', async () => {
    db.quotes = [accepted]; db.jobs = [job({ scheduledFor: '2027-01-04T09:00', assignedTech: 'Dana' })];
    window.history.replaceState(null, '', '/lenses/trades?room=schedule');
    render(<BlueprintTable />);
    fireEvent.click(await screen.findByRole('button', { name: /^Cancel / }));
    expect(calls('job-update-status')).toEqual([]);
    fireEvent.click(await screen.findByRole('button', { name: 'Yes, cancel the job' }));
    await waitFor(() => expect(calls('job-update-status')).toEqual([{ id: 'j1', status: 'cancelled' }]));
    expect(await screen.findByText('Job cancelled. It is off the schedule.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Cancel / })).toBeNull();
  });

  it('a pin and its line light up together', async () => {
    db.quotes = [quote()];
    render(<BlueprintTable />);
    fireEvent.click(await screen.findByRole('button', { name: 'Pin 2: Worktop' }));
    expect(screen.getByRole('button', { name: /2Worktop/ })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: /3Lights/ }));
    expect(screen.getByRole('button', { name: 'Pin 3: Lights' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Pin 2: Worktop' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('shows the real design with pins only on quoted parts, and says when it has moved on', async () => {
    db.quotes = [quote({ design: { id: 'b1', name: 'Wall arm', ready: true, headline: 'All 3 checks pass' }, lineItems: [{ desc: 'bar', qty: 1, unitPrice: 9 }, { desc: 'Labour', qty: 1, unitPrice: 0, needsPrice: true }] })];
    replies['quote-drawing'] = ok({ drawing: { path: 'M0 0L9 9', width: 1000, height: 500, pins: [{ desc: 'bar', at: [[500, 250]] }], changed: true, partial: false } });
    render(<BlueprintTable />);
    expect(await screen.findByRole('img', { name: 'Drawing of Wall arm' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Pin \d/ })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Pin 1: bar' })).toHaveStyle({ left: '50%', top: '50%' });
    expect(screen.getByText(/The design has changed/)).toBeInTheDocument();
    expect(screen.getByText('One line still needs your price.')).toBeInTheDocument();
    replies['quote-design-diff'] = ok({ changed: true, added: [{ desc: 'plate', qty: 2 }], removed: [], quantity: [], materialUsd: { from: 9, to: 20 }, check: { to: 'All 4 checks pass' } });
    press('Check the design for changes');
    expect(await screen.findByText('New: plate × 2')).toBeInTheDocument();
  });

  it('says why a drawing is missing instead of showing the sample', async () => {
    db.quotes = [quote({ design: { id: 'b1', name: 'Wall arm', ready: false, headline: 'Not checked' } })];
    replies['quote-drawing'] = no('The design behind this quote is no longer in your account.');
    render(<BlueprintTable />);
    expect(await screen.findByText(/no longer in your account/)).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: 'Sample kitchen plan' })).toBeNull();
  });

  it('writes the first quote with a new customer and leaves an unset price open', async () => {
    db.customers = []; db.items = [{ id: 'p1', name: 'Outlet', price: 85 }];
    render(<BlueprintTable />);
    fireEvent.click(await screen.findByRole('button', { name: 'Write a quote' }));
    press('Save draft');
    expect(screen.getByRole('alert')).toHaveTextContent('Give the quote a title.');
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Shed' } });
    fireEvent.change(screen.getByLabelText('Customer name'), { target: { value: 'Lee' } });
    fireEvent.change(screen.getByLabelText('Line 1'), { target: { value: 'Labour' } });
    fireEvent.change(screen.getByLabelText('Add from your price book'), { target: { value: 'p1' } });
    replies['quotes-create'] = no('Try that again.');
    press('Save draft');
    expect(await screen.findByText('Try that again.')).toBeInTheDocument();
    expect(screen.getByLabelText('Title')).toHaveValue('Shed');
    delete replies['quotes-create'];
    press('Save draft');
    await waitFor(() => expect(screen.queryByRole('form', { name: 'New quote' })).toBeNull());
    expect(calls('customer-upsert')).toHaveLength(1);
    expect(calls('quotes-create').at(-1)).toEqual({ customerId: 'c2', title: 'Shed', taxRate: 0, description: '', lineItems: [
      { desc: 'Labour', qty: 1, unitPrice: 0, source: 'You set this', needsPrice: true }, { desc: 'Outlet', qty: 1, unitPrice: 85, source: 'Price book' }] });
  });

  it('changes a draft, and a turned-down quote can be recorded and deleted', async () => {
    db.quotes = [quote()];
    render(<BlueprintTable />);
    fireEvent.click(await screen.findByRole('button', { name: 'Change it' }));
    press('Remove line 3');
    fireEvent.change(screen.getByLabelText('Line 1 price'), { target: { value: '900' } });
    press('Save draft');
    await waitFor(() => expect(calls('quotes-update')).toHaveLength(1));
    expect(calls('quotes-update')[0]).toMatchObject({ id: 'q1', lineItems: [{ desc: 'Tiles', unitPrice: 900, source: 'Marketplace' }, { desc: 'Worktop', qty: 2 }] });
    fireEvent.click(await screen.findByRole('button', { name: 'Mark as sent' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Customer said no' }));
    await waitFor(() => expect(calls('quotes-reject')).toEqual([{ id: 'q1' }]));
    press('Delete this quote');
    press('Confirm delete');
    await waitFor(() => expect(calls('quotes-delete')).toEqual([{ id: 'q1' }]));
  });

  it('invoices a finished job for the quote plus what was agreed, then records a payment', async () => {
    db.quotes = [accepted];
    db.jobs = [job({ status: 'on-site', scheduledFor: '2026-12-23T09:00', changeOrders: [{ id: 'c1', number: 1, status: 'approved', reason: '', taxRate: 0, total: 25, lineItems: [] }] })];
    render(<BlueprintTable />);
    fireEvent.click(await screen.findByRole('button', { name: 'Mark finished' }));
    const made = { id: 'i1', number: 'INV-00001', customerName: 'Rivera', jobId: 'j1', lineItems: [{ description: 'Tiles', qty: 1, unitPrice: 2535 }], subtotal: 2535, taxRate: 0, tax: 0, total: 2535, amountPaid: 0, status: 'unpaid' };
    replies['invoice-from-job'] = ok({ invoice: made, loggedHours: 3 });
    const make = await screen.findByRole('button', { name: 'Make invoice for $2,535.00' });
    db.jobs = [{ ...db.jobs[0], status: 'invoiced', invoiceId: 'i1' }]; db.invoices = [made];
    fireEvent.click(make);
    expect(await screen.findByText(/You logged 3 hours; the quote already covers labour/)).toBeInTheDocument();
    fireEvent.change(await screen.findByLabelText('Amount'), { target: { value: '1000' } });
    press('Record payment');
    await waitFor(() => expect(calls('invoices-record-payment')).toEqual([{ id: 'i1', amount: 1000, method: 'cash' }]));
  });

  it('holds the invoice while a change is waiting', async () => {
    window.history.replaceState(null, '', '/lenses/trades?room=invoice');
    db.quotes = [accepted];
    db.jobs = [job({ status: 'completed', changeOrders: [{ id: 'c1', number: 2, status: 'draft', reason: '', taxRate: 0, total: 5, lineItems: [] }] })];
    render(<BlueprintTable />);
    expect(await screen.findByText(/Change 2 is still waiting/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Make invoice/ })).toBeNull();
    press('Settle the change');
    expect(window.location.search).toBe('?room=onsite');
  });

  it('opens the job you pick, the quote a link names, and each room’s tools', async () => {
    window.history.replaceState(null, '', '/lenses/trades?quote=q0');
    db.quotes = [quote({ id: 'q0', title: 'Old shed' }), accepted]; db.jobs = [job()];
    render(<BlueprintTable />);
    expect(await screen.findByRole('heading', { name: 'Old shed' })).toBeInTheDocument();
    press('Jobs');
    fireEvent.click(within(screen.getByRole('region', { name: 'Jobs' })).getByRole('button', { name: /Kitchen refresh/ }));
    expect(screen.getByRole('button', { name: 'Schedule' })).toHaveAttribute('aria-current', 'page');
    press('Week calendar');
    expect(screen.getByRole('region', { name: 'Week calendar' })).toHaveTextContent('tool panel');
    expect(window.location.search).toBe('?room=schedule&tool=calendar');
    press('Kits');
    expect(screen.getByRole('link', { name: 'Welding' })).toHaveAttribute('href', '/lenses/welding');
  });

  it('says so when nothing loads, and tries again', async () => {
    replies['job-list'] = no('Sign in to see your jobs.');
    render(<BlueprintTable />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Sign in to see your jobs.');
    delete replies['job-list'];
    press('Try again');
    expect(await screen.findByRole('button', { name: 'Write a quote' })).toBeInTheDocument();
  });
});

describe('On site', () => {
  const show = async (j: Rec) => {
    window.history.replaceState(null, '', '/lenses/trades?room=onsite');
    db.quotes = [accepted]; db.jobs = [j];
    render(<BlueprintTable />);
    await screen.findByRole('region', { name: 'On site' });
  };
  const designed = job({ status: 'on-site', design: { id: 'b1', name: 'arm', ready: true, headline: 'All 3 checks pass' } });

  it('checks a measured size against the design and says why one was refused', async () => {
    await show(designed);
    replies['site-measure'] = ok({ dimensions: [{ id: 'BAR:geometry.width', part: 'bar', what: 'width', now: '30 mm' }] });
    press('Measured on site');
    fireEvent.change(await screen.findByLabelText('Size and unit'), { target: { value: '40' } });
    replies['site-measure'] = no('Say the unit too, like 24 in or 610 mm.');
    press('Check the design');
    expect(await screen.findByRole('alert')).toHaveTextContent('Say the unit too');
    expect(calls('site-measure').at(-1)).toEqual({ jobId: 'j1', dimension: 'BAR:geometry.width', value: '40' });
  });

  it('shows what a measurement does to the design before anything changes', async () => {
    await show({ ...designed, siteChanges: [{ id: 's1', part: 'bar', what: 'width', from: '30 mm', to: '20 mm', headline: '1 of 3 checks fails', verdict: 'fails', failing: ['bar: bending'], status: 'proposed' }] });
    expect(screen.getByText('bar width: 20 mm measured, 30 mm in the design.')).toBeInTheDocument();
    expect(screen.getByText('bar: bending')).toBeInTheDocument();
    press('Leave it');
    await waitFor(() => expect(calls('site-change-dismiss')).toEqual([{ jobId: 'j1', changeId: 's1' }]));
    press('Update the design');
    await waitFor(() => expect(calls('site-change-apply')).toEqual([{ jobId: 'j1', changeId: 's1' }]));
  });

  it("holds a change until every line has a price, then saves the prices before recording the customer's yes", async () => {
    await show({ ...designed, changeOrders: [{ id: 'c1', number: 1, status: 'draft', design: {}, reason: 'Measured on site.', taxRate: 10, total: 0, lineItems: [
      { desc: 'new bar', qty: 1, unitPrice: 30 }, { desc: 'Less: old bar', qty: 1, unitPrice: 10, credit: true }, { desc: 'Labour for this change', qty: 1, unitPrice: 0, needsPrice: true }] }] });
    expect(screen.getByRole('button', { name: 'Customer agreed' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Price: Labour for this change'), { target: { value: '20' } });
    expect(screen.getByText('Adds $44.00 with tax')).toBeInTheDocument();
    press('Customer agreed');
    await waitFor(() => expect(calls('change-order-approve')).toEqual([{ jobId: 'j1', changeOrderId: 'c1' }]));
    expect((calls('change-order-update')[0] as { lineItems: { unitPrice: number }[] }).lineItems[2].unitPrice).toBe(20);
  });

  it('adds extra work, shows the build sheet, and clocks somebody new in', async () => {
    await show(designed);
    fireEvent.change(screen.getByLabelText('Extra work'), { target: { value: 'Outlet' } });
    fireEvent.change(screen.getByLabelText('Price before tax'), { target: { value: '120' } });
    press('Add change');
    await waitFor(() => expect(calls('change-order-create')).toEqual([{ jobId: 'j1', desc: 'Outlet', amount: 120 }]));
    replies['job-build-sheet'] = ok({ design: { headline: '', ready: true }, parts: [{ names: ['bar'], qty: 2, size: '500 mm' }], stock: [], steps: [{ text: 'Start with bar.' }] });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Build sheet' })).toBeEnabled());
    press('Build sheet');
    expect(await screen.findByText('Start with bar.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Hours for'), { target: { value: '+' } });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Sam' } });
    press('Add');
    await waitFor(() => expect(screen.getByLabelText('Hours for')).toHaveValue('t2'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Clock in' })).toBeEnabled());
    press('Clock in');
    await waitFor(() => expect(calls('timesheets-clock-in')).toEqual([{ technicianId: 't2', jobId: 'j1' }]));
  });
});
