/** The two artifact desks (services, consulting): editor saves, filters, and what each report is built from. */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

type Item = { id: string; title: string; data: Record<string, unknown>; meta: { status: string } };
const h = vi.hoisted(() => ({
  book: {} as Record<string, unknown[]>, create: vi.fn(async (..._a: unknown[]) => ({})), update: vi.fn(async (..._a: unknown[]) => ({})), remove: vi.fn(async (..._a: unknown[]) => ({})),
  act: vi.fn(async (..._a: unknown[]) => ({})), lensRun: vi.fn(),
}));
vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: (_d: string, type: string) => ({ items: (h.book[type] ??= []), isLoading: false, isError: false, error: null, refetch: vi.fn(), create: h.create, update: h.update, remove: h.remove }),
}));
vi.mock('@/lib/hooks/use-lens-artifacts', () => ({ useRunArtifact: () => ({ mutateAsync: h.act, isPending: false }) }));
vi.mock('@/lib/api/client', () => ({ api: { get: vi.fn(async () => ({ data: { artifacts: [] } })) }, apiHelpers: {}, lensRun: (...a: unknown[]) => h.lensRun(...a), isForbidden: () => false }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/hooks/useRealtimeLens', () => ({ useRealtimeLens: () => ({ latestData: null, alerts: [], insights: [], isLive: false, lastUpdated: null }) }));
vi.mock('@/components/lens/DraftedTextarea', () => ({ DraftedTextarea: () => null }));

import { ServicesDeskPanel } from '@/components/services/ServicesDeskPanel';
import { ConsultingDeskPanel } from '@/components/consulting/ConsultingDeskPanel';

const ok = (result: unknown) => ({ data: { ok: true, error: null, result } });
let replies: Record<string, unknown>;
const item = (id: string, title: string, data: object, status = 'active'): Item => ({ id, title, data: data as Record<string, unknown>, meta: { status } });
const payload = (action: string) => h.lensRun.mock.calls.filter((c) => c[1] === action).at(-1)?.[2]?.artifact?.data;
const type = (el: Element, value: string) => fireEvent.change(el, { target: { value } });
/** Input under a visible label (these editors use sibling labels). */
const under = (label: string | RegExp) => screen.getByText(label, { selector: 'label' }).parentElement!.querySelector('input,select,textarea')!;

beforeEach(() => {
  Object.keys(h.book).forEach((k) => delete h.book[k]);
  [h.create, h.update, h.remove, h.act, h.lensRun].forEach((f) => f.mockClear());
  replies = {};
  h.lensRun.mockImplementation(async (_d: string, action: string) => replies[action] ?? ok({}));
});

describe('ServicesDeskPanel', () => {
  const tab = (name: RegExp) => fireEvent.click(screen.getAllByRole('button', { name })[0]);
  const report = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }));

  beforeEach(() => {
    h.book.Appointment = [
      item('a1', 'Ana cut', { clientName: 'Ana', clientId: 'c1', serviceType: 'Cut', provider: 'Jo', date: '2026-12-22', time: '10:00', duration: 45, price: 40 }, 'booked'),
      item('a2', 'Ben dye', { clientName: 'Ben', serviceType: 'Dye', provider: 'Jo', date: '2026-12-22', time: '12:00', price: 90 }, 'cancelled'),
      item('a3', 'Cy cut', { clientName: 'Cy', serviceType: 'Cut', date: '2026-12-20' }, 'no_show'),
    ];
    h.book.Client = [item('c1', 'Ana', { email: 'ana@example.test', phone: '555', visitHistory: 4, totalSpend: 160 })];
    h.book.StaffMember = [item('s1', 'Jo', { role: 'Stylist', skills: ['Cut'], bookingsThisMonth: 9, revenueThisMonth: 900, retentionRate: 80 })];
    h.book.Transaction = [item('t1', 'Sale 1', { clientName: 'Ana', staffMember: 'Jo', services: ['Cut'], total: 40, paymentMethod: 'cash' }, 'completed')];
    h.book.Product = [item('p1', 'Shampoo', { sku: 'SH1', stockLevel: 1, reorderLevel: 5, retailPrice: 10, salesVelocity: 2 })];
    h.book.ServiceItem = [item('i1', 'Haircut', { category: 'Hair', duration: 45, price: 40, addOns: ['Wash'] })];
    replies.bookingGridList = ok({ bookings: [{ id: 'g1', client: 'Dee', service: 'Cut', staff: 'Max', date: '2026-12-23', time: '11:00', duration: 30, price: 0, status: 'booked', contact: { email: 'dee@example.test' } }] });
    replies.clientProfileList = ok({ profiles: [{ clientKey: 'dee', name: 'Dee', phone: '556' }] });
  });

  it('builds each report from the records it names', async () => {
    render(<ServicesDeskPanel />);
    tab(/Appointments/);
    await screen.findByText('Dee');
    report(/Reminder/);
    await waitFor(() => expect(payload('reminderGenerate')).toBeTruthy());
    expect(payload('reminderGenerate').appointments).toEqual([
      expect.objectContaining({ id: 'a1', date: '2026-12-22T10:00', email: 'ana@example.test', phone: '555' }),
      expect.objectContaining({ id: 'g1', date: '2026-12-23T11:00', email: 'dee@example.test', phone: '' }),
    ]);
    const buttons = screen.getAllByRole('button').filter((b) => /schedule|gap|optimi/i.test(b.textContent || ''));
    fireEvent.click(buttons.at(-1)!);
    await waitFor(() => expect(payload('scheduleOptimize')).toBeTruthy());
    const opt = payload('scheduleOptimize').appointments;
    expect(opt.map((a: { client: string }) => a.client)).toEqual(['Ana', 'Cy']);
    expect(Date.parse(opt[0].endTime) - Date.parse(opt[0].time)).toBe(45 * 60000);
  });

  it('runs commission, retention and stock reports, and shows a refusal', async () => {
    render(<ServicesDeskPanel />);
    tab(/Appointments/);
    await screen.findByText('Dee');
    h.lensRun.mockImplementation(async (_d: string, a: string) => (a === 'supplyCheck' ? { data: { ok: false, error: 'no stock file', result: null } } : ok({})));
    for (const [re, action] of [[/Commission/, 'commissionCalc'], [/Retention/, 'clientRetentionReport'], [/Inventory|Supply/, 'supplyCheck']] as const) {
      const all = screen.getAllByRole('button', { name: re });
      fireEvent.click(all.at(-1)!);
      await waitFor(() => expect(payload(action)).toBeTruthy());
      await waitFor(() => expect(all.at(-1)!).toBeEnabled());
    }
    expect(payload('commissionCalc').sales).toEqual([{ amount: 40, salesperson: 'Jo', description: 'Cut' }]);
    expect(payload('clientRetentionReport').clients).toEqual([expect.objectContaining({ name: 'Ana', visits: 4, totalRevenue: 160 })]);
    expect(payload('supplyCheck').materials).toEqual([expect.objectContaining({ name: 'Shampoo', currentStock: 1, reorderPoint: 5 })]);
    expect(await screen.findByText(/Action failed: no stock file/)).toBeInTheDocument();
  });

  it('creates an appointment linked to a client, and links an unmatched profile', async () => {
    render(<ServicesDeskPanel />);
    tab(/Appointments/);
    fireEvent.click(screen.getAllByRole('button', { name: /^New/ })[0]);
    type(screen.getByPlaceholderText('Name...'), 'Ana trim');
    type(under(/^Client Record/), 'c1');
    expect(under('Client Name')).toHaveValue('Ana');
    type(under('Provider'), 'Jo');
    type(under('Duration (min)'), '30');
    type(under('Price ($)'), '25.5');
    fireEvent.click(screen.getByLabelText(/Recurring Appointment/));
    type(under('Frequency'), 'monthly');
    fireEvent.click(screen.getByRole('button', { name: /^(Save|Create|Update)/ }));
    await waitFor(() => expect(h.create).toHaveBeenCalledTimes(1));
    expect(h.create.mock.calls[0][0]).toMatchObject({ title: 'Ana trim', data: { clientId: 'c1', clientName: 'Ana', provider: 'Jo', duration: 30, price: 25.5, recurring: true, recurringFrequency: 'monthly' } });
    await waitFor(() => expect(screen.queryByPlaceholderText('Name...')).not.toBeInTheDocument());
    tab(/Clients/);
    fireEvent.click(await screen.findByRole('button', { name: 'Create Desk client for Dee' }));
    await waitFor(() => expect(h.create.mock.calls.at(-1)![0]).toMatchObject({ title: 'Dee', data: { phone: '556' } }));
  });

  it.each([
    [/Services/, 'Haircut', { 'Duration (min)': '60', 'Price ($)': '55', 'Add-on Services (comma-separated)': 'Wash, Dry' }, 'i1', { duration: 60, price: 55, addOns: ['Wash', 'Dry'] }],
    [/Staff/, 'Jo', { 'Commission (%)': '12', 'Retention Rate (%)': '85', Phone: '557' }, 's1', { commissionRate: 12, retentionRate: 85, phone: '557' }],
    [/Transactions|POS|Sales/, 'Sale 1', { 'Subtotal ($)': '35', 'Tax ($)': '5', 'Discount Code': 'X' }, 't1', { subtotal: 35, tax: 5, discountCode: 'X' }],
    [/Products|Inventory/, 'Shampoo', { SKU: 'SH2', 'Stock Level': '20', Supplier: 'Acme' }, 'p1', { sku: 'SH2', stockLevel: 20, supplier: 'Acme' }],
    [/Clients/, 'Ana', { Phone: '558', 'Total Visits': '5', 'Allergies / Sensitivities': 'Latex' }, 'c1', { phone: '558', visitHistory: 5, allergies: 'Latex' }],
  ])('edits a record on %s', async (name, title, fields, id, want) => {
    render(<ServicesDeskPanel />);
    tab(name);
    fireEvent.click((await screen.findAllByRole('button', { name: 'Edit' }))[0]);
    expect(screen.getByPlaceholderText('Name...')).toHaveValue(title);
    for (const [label, value] of Object.entries(fields)) type(under(label), value);
    fireEvent.click(screen.getByRole('button', { name: /^(Save|Update)/ }));
    await waitFor(() => expect(h.update).toHaveBeenCalledWith(id, expect.objectContaining({ title, data: expect.objectContaining(want) })));
  });
});

describe('ConsultingDeskPanel', () => {
  beforeEach(() => {
    h.book.Engagement = [
      item('e1', 'Audit', { name: 'Audit', client: 'Acme', status: 'active', totalFee: 5000, engagementType: 'Strategy', description: 'ledger review' }),
      item('e2', 'Rollout', { name: 'Rollout', client: 'Bolt', status: 'draft' }),
    ];
  });

  it('creates, edits, filters, analyses and deletes', async () => {
    render(<ConsultingDeskPanel mode="engagements" />);
    fireEvent.click(await screen.findByRole('button', { name: /^New$/ }));
    type(under('Name'), 'Plan');
    type(under('Client'), 'Core');
    type(under('Total Fee'), '1200.50');
    type(under('Hourly Rate'), '90');
    const save = () => fireEvent.click(screen.getByRole('button', { name: /^(Save|Create|Update)/ }));
    save();
    await waitFor(() => expect(h.create).toHaveBeenCalledWith(expect.objectContaining({ title: 'Plan', data: expect.objectContaining({ client: 'Core', totalFee: 1200.5, hourlyRate: 90, status: 'draft' }) })));
    fireEvent.click(await screen.findByText('Audit'));
    expect(under('Total Fee')).toHaveValue(5000);
    type(under('Status'), 'completed');
    save();
    await waitFor(() => expect(h.update).toHaveBeenCalledWith('e1', expect.objectContaining({ meta: expect.objectContaining({ status: 'completed' }) })));
    type(screen.getByPlaceholderText('Search...'), 'LEDGER');
    expect(screen.queryByText('Rollout')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Activate' }));
    expect(h.act).toHaveBeenCalledWith({ id: 'e1', action: 'analyze' });
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(h.remove).toHaveBeenCalledWith('e1');
    type(screen.getByLabelText('Filter by status'), 'draft');
    expect(screen.getByText(/No Engagement items yet/)).toBeInTheDocument();
  });

  it('reads logged time from the practice store, billed or not', async () => {
    replies['engagement-list'] = ok({ engagements: [{ id: 'x', name: 'Audit', rate: 1, status: 'active', timeEntries: [{ id: 't1', hours: 2, date: '2026-12-01', invoiceId: 'i1' }, { id: 't2', hours: 1.5, date: '2026-12-02', note: 'Call' }] }] });
    const { container } = render(<ConsultingDeskPanel mode="timesheets" />);
    expect(await screen.findByText(/Total logged: 3.5h/)).toBeInTheDocument();
    expect(within(container).getByText('Billed')).toBeInTheDocument();
    expect(within(container).getByText('Unbilled')).toBeInTheDocument();
  });

  it('says the practice records could not be loaded', async () => {
    h.lensRun.mockRejectedValue(new Error('offline'));
    render(<ConsultingDeskPanel mode="proposals" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Practice records could not be loaded.');
  });
});
