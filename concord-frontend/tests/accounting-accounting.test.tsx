import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent, within } from '@testing-library/react';
import fs from 'node:fs';
import path from 'node:path';
import { checkLensTokens } from '@/lib/lens-kit/contrast';
import { wrap, byAction } from './_lens-kit-harness';

const lensCall = vi.fn();
vi.mock('@/lib/lens-kit/api', () => ({ lensCall: (...a: unknown[]) => lensCall(...a), unwrapLensResponse: vi.fn() }));
import { AccountingApp } from '@/components/accounting/accounting/AccountingApp';

const inv = (o: Record<string, unknown>) => ({ id: 'i1', number: 'INV-00001', customerName: 'Ada', total: 100, status: 'open', ...o });

describe('Accounting', () => {
  beforeEach(() => lensCall.mockReset());

  it('says why when there are no invoices', async () => {
    lensCall.mockImplementation(byAction({ 'accounting.invoice-list': { ok: true, result: { invoices: [] } } }));
    wrap(<AccountingApp />);
    expect((await screen.findByTestId('lens-empty')).textContent).toMatch(/posts a receivable/);
  });

  it('lists invoices and sums only the open ones; a posted total cites its journal entry', async () => {
    lensCall.mockImplementation(byAction({ 'accounting.invoice-list': { ok: true, result: { invoices: [
      inv({ id: 'i1', total: 300, journalEntryId: 'je_7', dueAt: '2026-12-15' }), inv({ id: 'i2', number: 'INV-00002', customerName: 'Bo', total: 50, status: 'paid' }),
    ] } } }));
    wrap(<AccountingApp />);
    expect(await screen.findByText('INV-00001 · Ada')).toBeTruthy();
    expect(within(screen.getByTestId('accounting-open')).getByText('$300.00')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /Mark paid/ })).toHaveLength(1);
    expect(screen.queryByText(/no source:/)).toBeNull();
  });

  it("shows the server's own reason when it refuses", async () => {
    lensCall.mockImplementation(byAction({ 'accounting.invoice-list': { ok: false, error: 'STATE unavailable' } }));
    wrap(<AccountingApp />);
    expect((await screen.findByTestId('lens-error')).textContent).toMatch(/STATE unavailable/);
  });

  it("creates an invoice, showing the server's refusal first", async () => {
    const seen: Record<string, unknown>[] = [];
    lensCall.mockImplementation(byAction({
      'accounting.invoice-list': { ok: true, result: { invoices: [] } },
      'accounting.invoice-create': (i) => { seen.push(i); return seen.length === 1 ? { ok: false, error: 'Total must be a number greater than 0.' } : { ok: true, result: { invoice: inv({}) } }; },
    }));
    wrap(<AccountingApp />);
    fireEvent.click((await screen.findAllByRole('button', { name: 'New invoice' }))[0]);
    const d = screen.getByRole('dialog', { name: 'New invoice' });
    fireEvent.change(within(d).getByLabelText(/Customer/), { target: { value: 'Ada' } });
    fireEvent.click(within(d).getByRole('button', { name: 'Save' }));
    expect(await within(d).findByText(/greater than 0/)).toBeTruthy();
    fireEvent.change(within(d).getByLabelText(/Total/), { target: { value: '120' } });
    fireEvent.click(within(d).getByRole('button', { name: 'Save' }));
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(seen[1]).toEqual({ customerName: 'Ada', total: 120 });
  });

  it('marks an open invoice paid by id', async () => {
    lensCall.mockImplementation(byAction({ 'accounting.invoice-list': { ok: true, result: { invoices: [inv({})] } }, 'accounting.invoice-mark-paid': { ok: true, result: {} } }));
    wrap(<AccountingApp />);
    fireEvent.click(await screen.findByRole('button', { name: 'Mark paid INV-00001' }));
    await vi.waitFor(() => expect(lensCall).toHaveBeenCalledWith('accounting', 'invoice-mark-paid', { id: 'i1' }));
  });

  it('its tokens meet the contrast contract in every mode', () => {
    const css = fs.readFileSync(path.join(__dirname, '../components/accounting/accounting/accounting.css'), 'utf8');
    expect(checkLensTokens(css).failures).toEqual([]);
  });
});
