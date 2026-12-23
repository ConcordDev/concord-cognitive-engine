/// <reference types="@testing-library/jest-dom/vitest" />
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
import QuotedJobsPanel from './QuotedJobsPanel';

const ok = (result: unknown) => ({ data: { ok: true, result } });
const job = { id: 'j1', number: 'JOB-1', customerName: 'Sam', description: 'Wall arm', status: 'unassigned', quoteId: 'q1', quotedTotal: 100, design: { id: 'b1', name: 'arm', ready: true, headline: 'Passes every check that ran.' } };
const calls = (action: string) => lensRun.mock.calls.filter(([c]) => c.action === action).map(([c]) => c.input);
let jobs: unknown[];
let replies: Record<string, unknown>;
beforeEach(() => {
  jobs = [job]; replies = {};
  lensRun.mockReset();
  lensRun.mockImplementation(async ({ action }: { action: string }) => (action === 'job-list' ? ok({ jobs }) : replies[action] ?? ok({})));
});

describe('QuotedJobsPanel', () => {
  it('shows only jobs that came from a quote', async () => {
    jobs = [{ ...job, id: 'j2', quoteId: undefined }];
    render(<QuotedJobsPanel />);
    expect(await screen.findByText(/When a customer accepts a quote/)).toBeInTheDocument();
  });

  it('checks a measured size against the design and says why one was refused', async () => {
    replies['site-measure'] = ok({ dimensions: [{ id: 'BAR:geometry.width', part: 'bar', what: 'width', now: '30 mm' }] });
    render(<QuotedJobsPanel />);
    fireEvent.click(await screen.findByRole('button', { name: 'Measured on site' }));
    fireEvent.change(await screen.findByLabelText('Size and unit'), { target: { value: '40' } });
    replies['site-measure'] = { data: { ok: false, message: 'Say the unit too, like 24 in or 610 mm.' } };
    fireEvent.click(screen.getByRole('button', { name: 'Check the design' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Say the unit too');
    expect(calls('site-measure').at(-1)).toEqual({ jobId: 'j1', dimension: 'BAR:geometry.width', value: '40' });
  });

  it("holds a change until every line has a price, then saves the prices before recording the customer's yes", async () => {
    jobs = [{ ...job, changeOrders: [{ id: 'c1', number: 1, status: 'draft', reason: 'Measured on site.', taxRate: 10, total: 0, lineItems: [
      { desc: 'new bar', qty: 1, unitPrice: 30 }, { desc: 'Less: old bar', qty: 1, unitPrice: 10, credit: true }, { desc: 'Labour for this change', qty: 1, unitPrice: 0, needsPrice: true }] }] }];
    render(<QuotedJobsPanel />);
    const agree = await screen.findByRole('button', { name: 'Customer agreed' });
    expect(agree).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Price: Labour for this change'), { target: { value: '20' } });
    expect(screen.getByText('Adds $44.00 with tax')).toBeInTheDocument();
    fireEvent.click(agree);
    await waitFor(() => expect(calls('change-order-approve')).toEqual([{ jobId: 'j1', changeOrderId: 'c1' }]));
    expect((calls('change-order-update')[0] as { lineItems: { unitPrice: number }[] }).lineItems[2].unitPrice).toBe(20);
  });

  it('invoices a finished job for the quote plus what was agreed', async () => {
    jobs = [{ ...job, status: 'completed', changeOrders: [{ id: 'c1', number: 1, status: 'approved', reason: '', taxRate: 0, total: 25, lineItems: [] }] }];
    replies['invoice-from-job'] = ok({ invoice: { number: 'INV-00001', total: 125 }, loggedHours: 3 });
    render(<QuotedJobsPanel />);
    fireEvent.click(await screen.findByRole('button', { name: 'Invoice this job' }));
    fireEvent.click(screen.getByRole('button', { name: 'Make invoice for $125.00' }));
    expect(await screen.findByRole('status')).toHaveTextContent("INV-00001 made for $125.00. You logged 3 hours; the quote already covers labour, so they weren't added.");
  });
});
