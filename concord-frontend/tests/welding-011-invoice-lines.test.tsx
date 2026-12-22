// §6-flagged fixer-authored gate for FIX-welding-011 (B6).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { actionOf } from './helpers/exercise';

const lensRunMock = vi.fn();
const INV = {
  id: 'inv_1', invoiceNumber: 'INV-0001', jobId: 'job_1', client: 'Acme', title: 'Frame weld',
  lineItems: [
    { description: 'Labor', quantity: 2, unitPrice: 100, kind: 'labor' },
    { description: 'Steel', quantity: 1, unitPrice: 200, kind: 'material' },
  ],
  subtotal: 400, tax: 0, amount: 400, amountPaid: 0, balance: 400, status: 'unpaid',
  issuedDate: '2026-03-01', dueDate: '2026-03-31', payments: [], createdAt: '2026-03-01T00:00:00.000Z',
};

vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRunMock(...a) }));
vi.mock('@/components/viz', () => ({ ChartKit: () => <div>chart</div> }));

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
afterEach(() => cleanup());

beforeEach(() => {
  lensRunMock.mockReset();
  lensRunMock.mockImplementation(async (...a: unknown[]) => {
    const action = actionOf(a);
    if (action === 'ops-summary') return { data: { ok: true, result: { activeJobs: 1, completedJobs: 0, pipelineValue: 400, outstanding: 400, collected: 0, overdueInvoices: 0, certAtRisk: 0 } } };
    if (action === 'calendar') return { data: { ok: true, result: { days: [], unscheduled: [], crewLoad: {}, scheduledCount: 0 } } };
    if (action === 'job-list') return { data: { ok: true, result: { jobs: [] } } };
    if (action === 'invoice-list') return { data: { ok: true, result: { invoices: [INV], outstanding: INV.balance, collected: 0, overdueCount: 0 } } };
    if (action === 'invoice-update') {
      const input = a[2] as { lineItems: { description: string; quantity: number; unitPrice: number; kind: string }[] };
      const subtotal = input.lineItems.reduce((t, li) => t + li.quantity * li.unitPrice, 0);
      Object.assign(INV, { lineItems: input.lineItems, subtotal, amount: subtotal, balance: subtotal });
      return { data: { ok: true, result: { invoice: { ...INV } } } };
    }
    return { data: { ok: true, result: {} } };
  });
  vi.spyOn(window, 'alert').mockImplementation(() => {});
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn(async () => {}) } });
});

describe('FIX-welding-011 invoice lines are editable', () => {
  it('edits a line quantity and saves recomputed totals', async () => {
    const { WeldingOperations } = await import('@/components/welding/WeldingOperations');
    render(<WeldingOperations />);
    await settle();
    const tab = screen.getAllByRole('button').find((x) => (x.textContent || '').trim() === 'Invoices');
    expect(tab).toBeTruthy();
    await act(async () => { fireEvent.click(tab!); await new Promise((r) => setTimeout(r, 25)); });
    await screen.findByText('Invoice lines');
    const qty = screen.getByLabelText('Line 1 quantity') as HTMLInputElement;
    fireEvent.change(qty, { target: { value: '3' } });
    fireEvent.click(screen.getByText('Save lines'));
    await settle();
    const update = lensRunMock.mock.calls.find((c) => actionOf(c) === 'invoice-update');
    expect(update).toBeTruthy();
    expect((update![2] as { lineItems: unknown[] }).lineItems[0]).toMatchObject({ description: 'Labor', quantity: 3, unitPrice: 100 });
    await vi.waitFor(() => { expect(document.body.textContent).toContain('$500'); });
  });
});
