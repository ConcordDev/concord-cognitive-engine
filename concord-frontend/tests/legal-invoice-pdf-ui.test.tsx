import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

const lensRun = vi.fn();
const downloadBase64 = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
vi.mock('@/lib/legal-download', async (orig) => ({ ...(await orig<typeof import('@/lib/legal-download')>()), downloadBase64: (...a: unknown[]) => downloadBase64(...a) }));
vi.mock('@/components/common/Toasts', () => ({ showToast: vi.fn() }));

import { InvoicesPanel } from '@/components/legal/InvoicesPanel';
import { entryCount } from '@/lib/legal-download';

const INV = { id: 'inv1', number: 'INV-00001', matterId: 'm1', matterName: 'Harbour v. Ridgeline', clientName: 'Harbour Bakery LLC', issuedAt: '2026-12-17', dueAt: '2027-01-16', lineItems: [{ entryId: 'e1', date: '2026-12-17', description: 'Review', hours: 0.1, rate: 275, amount: 27.5 }], subtotal: 27.5, taxRate: 0, tax: 0, total: 27.5, status: 'open' };

beforeEach(() => {
  lensRun.mockReset(); downloadBase64.mockReset();
  lensRun.mockImplementation(async ({ action }: { action: string }) => {
    if (action === 'invoices-list') return { data: { ok: true, result: { invoices: [INV] } } };
    if (action === 'matters-list') return { data: { ok: true, result: { matters: [] } } };
    if (action === 'firm-profile-get') return { data: { ok: true, result: { firm: { name: '', address: '', phone: '', email: '' } } } };
    if (action === 'invoices-pdf') return { data: { ok: true, result: { body: 'JVBERi0=', fileName: 'INV-00001.pdf', mime: 'application/pdf' } } };
    return { data: { ok: true, result: {} } };
  });
});

describe('invoice list', () => {
  it('says "1 time entry" and shows the due date', async () => {
    render(<InvoicesPanel />);
    expect(await screen.findByText(/1 time entry · issued 2026-12-17 · due 2027-01-16/)).toBeTruthy();
    expect(entryCount(2)).toBe('2 time entries');
  });
  it('the PDF button downloads what the server built', async () => {
    render(<InvoicesPanel />);
    fireEvent.click(await screen.findByRole('button', { name: /Download INV-00001 as PDF/ }));
    await waitFor(() => expect(downloadBase64).toHaveBeenCalledWith('JVBERi0=', 'INV-00001.pdf', 'application/pdf'));
  });
});
