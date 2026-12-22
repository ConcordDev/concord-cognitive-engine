import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const lensRun = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ lensRun, api: { get: vi.fn(), post: vi.fn() } }));
import { InvoiceManager } from '@/components/consulting/InvoiceManager';
import { usd } from '@/components/consulting/money';

const draft = {
  id: 'i1', number: 'INV-0001', engagementId: 'e1', engagementName: 'Strategy', client: 'Acme',
  lineItems: [{ timeEntryId: 't', hours: 0.01, date: '2026-12-18', note: '', rate: 85, amount: 0.85 }],
  subtotal: 0.85, taxRate: 0, tax: 0, total: 0.85, status: 'draft', issuedAt: null, dueDate: '2027-01-17', paidAt: null,
};

function mount(invoices: unknown[]) {
  lensRun.mockImplementation((_d: string, action: string) => {
    if (action === 'invoice-list') return Promise.resolve({ data: { ok: true, result: { invoices, outstanding: 0, overdue: 0, collected: 0 } } });
    return Promise.resolve({ data: { ok: true, result: {} } });
  });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={qc}><InvoiceManager engagements={[{ id: 'e1', name: 'Strategy' }]} /></QueryClientProvider>);
}

describe('money', () => {
  it('shows dollars and cents', () => {
    expect(usd(2500)).toBe('$2,500.00');
    expect(usd(0.85)).toBe('$0.85');
    expect(usd(undefined)).toBe('$0.00');
  });
});

describe('InvoiceManager step 8', () => {
  beforeEach(() => lensRun.mockReset());

  it('a draft shows to the cent and issuing is a confirmed step', async () => {
    mount([draft]);
    expect(await screen.findByText('$0.85')).toBeTruthy();
    expect(screen.getByText(/not issued yet/)).toBeTruthy();
    fireEvent.click(screen.getByText('Issue'));
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(/can no longer be deleted, only voided/);
    expect(lensRun).not.toHaveBeenCalledWith('consulting', 'invoice-issue', expect.anything());
    fireEvent.click(screen.getByText('Issue invoice'));
    await waitFor(() => expect(lensRun).toHaveBeenCalledWith('consulting', 'invoice-issue', { id: 'i1' }));
  });

  it('an issued invoice offers Void, not Delete', async () => {
    mount([{ ...draft, status: 'issued', issuedAt: '2026-12-18' }]);
    await screen.findByText('INV-0001 · Acme');
    expect(screen.getByLabelText('Void invoice INV-0001')).toBeTruthy();
    expect(screen.queryByLabelText('Delete invoice INV-0001')).toBeNull();
  });
});
