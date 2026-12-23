// The Project Desk: its job editor is a real dialog, and the job tools add up what is typed.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const { create, update, createInvoice } = vi.hoisted(() => ({ createInvoice: vi.fn(async (_: unknown) => ({ data: { dtuId: 'inv-1' } })), create: vi.fn(async () => {}), update: vi.fn(async () => {}) }));
const job = {
  id: 'art-1', title: 'Kitchen refit', createdAt: '', updatedAt: '', version: 1,
  meta: { tags: [], status: 'in_progress', visibility: 'private' },
  data: { name: 'Kitchen refit', type: 'Job', status: 'in_progress', description: 'New units', client: 'Acme', address: '1 High St', phone: '', value: 1000, startDate: '2026-01-05', endDate: '2026-02-05', notes: '' },
};
vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({ items: [job], isLoading: false, isError: false, error: null, refetch: vi.fn(), create, update, remove: vi.fn() }),
}));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: vi.fn() }));
vi.mock('@/lib/hooks/use-lens-artifacts', () => ({ useRunArtifact: () => ({ mutateAsync: vi.fn(), isPending: false }) }));
vi.mock('@/lib/api/client', () => ({ apiHelpers: { economy: { createInvoice } }, lensRun: vi.fn(async () => ({ data: { ok: true, result: { jobs: [] } } })) }));

import ProjectDeskPanel from '@/components/trades/ProjectDeskPanel';

const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByPlaceholderText(label), { target: { value } });
const tool = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => { create.mockClear(); update.mockClear(); });

describe('the job editor', () => {
  const open = () => { fireEvent.click(screen.getAllByRole('button', { name: /^New Job/ })[0]); return screen.getByRole('dialog', { name: 'New Job' }); };

  it('takes focus, and closes on Escape or a click outside but not inside', () => {
    render(<ProjectDeskPanel />);
    let box = open();
    expect(box.contains(document.activeElement)).toBe(true);
    fireEvent.click(box);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.keyDown(screen.getByPlaceholderText('Job name...'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    box = open();
    fireEvent.click(box.parentElement!);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(create).not.toHaveBeenCalled();
  });

  it('asks for a name before saving, then saves what was typed', async () => {
    render(<ProjectDeskPanel />);
    const box = open();
    const save = within(box).getByRole('button', { name: /^(Create|Save)/ });
    fireEvent.click(save);
    expect(screen.getByText('A job needs a name.')).toBeInTheDocument();
    type('Job name...', 'Loft'); type('Client name', 'Bo'); type('Street address', '2 Low Rd'); type('0.00', '250');
    fireEvent.click(save);
    await waitFor(() => expect(create).toHaveBeenCalledWith(expect.objectContaining({ title: 'Loft', data: expect.objectContaining({ client: 'Bo', address: '2 Low Rd', value: 250 }) })));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

describe('the job tools', () => {
  const show = () => { const { container } = render(<ProjectDeskPanel />); fireEvent.click(screen.getByRole('button', { name: 'Detail' })); return container; };
  const fill = (root: HTMLElement, type: string, values: string[]) => { const at = root.querySelectorAll<HTMLInputElement>(`input[type="${type}"]`); values.forEach((value, i) => fireEvent.change(at[i], { target: { value } })); };

  it('puts a phase on the timeline', () => {
    const c = show(); tool('Timeline');
    type('e.g. Rough Framing', 'Demolition'); fill(c, 'date', ['2026-01-05', '2026-01-19']); tool('Add Phase');
    expect(screen.getByText('Demolition')).toBeInTheDocument();
  });

  it('adds up an estimate with its markup', () => {
    const c = show(); tool('Estimate Builder'); tool('Add Line Item');
    type('Item description', 'Oak'); fill(c.querySelector('tbody')!, 'number', ['3', '100', '10']);
    expect(screen.getAllByText(/\$330/).length).toBeGreaterThan(0);
  });

  it('carries an approved change, hours and materials through to profit and loss', () => {
    const c = show();
    tool('Change Orders'); type('Client requested additional outlet...', 'Extra outlet'); type('0.00', '500'); tool('Add CO');
    fireEvent.change(screen.getByText('Extra outlet').closest('.flex.items-center')!.querySelector('select')!, { target: { value: 'approved' } });
    expect(screen.getByText('$1,500.00')).toBeInTheDocument();
    tool('Time Tracking'); type('Name', 'Ana'); fill(c, 'date', ['2026-01-06']); fill(c, 'time', ['08:00', '12:00']); fill(c, 'number', ['50']); tool('Log Time');
    fireEvent.click(screen.getAllByRole('button', { name: 'Materials' }).at(-1)!);
    type('e.g. 2x4 Lumber', 'Oak'); fill(c, 'number', ['10', '20']); tool('Add');
    tool('P&L');
    expect(screen.getByText('$440.00')).toBeInTheDocument(); // 200 labour + 200 materials + 10% overhead
    expect(screen.getAllByText('$1,060.00').length).toBeGreaterThan(0);
  });

  it('logs a site note', () => {
    show(); tool('Photos'); type('e.g. Kitchen', 'Pantry'); tool('Log Entry');
    expect(screen.getByText(/Pantry/)).toBeInTheDocument();
  });

  it('sends an invoice only once a line says what it is for', async () => {
    const c = show(); tool('Invoice');
    const send = screen.getByRole('button', { name: /Create Invoice/ });
    expect(send).toBeDisabled();
    type(/^Descript/, 'Fit units'); fill(c, 'number', ['2', '75']); type('Client name', 'Acme');
    expect(screen.getAllByText('$150.00').length).toBeGreaterThan(0);
    fireEvent.click(send);
    await waitFor(() => expect(createInvoice).toHaveBeenCalledWith(expect.objectContaining({ payerName: 'Acme', lineItems: [{ description: 'Fit units', quantity: 2, unitPrice: 75 }] })));
    expect(await screen.findByText(/inv-1/, { selector: 'span' })).toBeInTheDocument();
  });
});
