/// <reference types="@testing-library/jest-dom/vitest" />
// FIX-trades-004: a draft quote exposed only Send, with no way to open or edit
// it. A draft opens, saves to the same quote, and says why a save was refused.
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
import QuotesPanel from './QuotesPanel';

const ok = (result: unknown) => ({ data: { ok: true, result } });
const quote = { id: 'q1', customerId: 'c1', title: 'Deck repair', lineItems: [{ desc: 'Boards', qty: 2, unitPrice: 30 }], subtotal: 60, taxRate: 0, tax: 0, total: 60, status: 'draft', createdAt: '2026-01-01T00:00:00Z' };
let save: unknown;
beforeEach(() => {
  save = ok({ quote });
  lensRun.mockReset();
  lensRun.mockImplementation(async (spec: { action: string }) => (
    spec.action === 'quotes-list' ? ok({ quotes: [quote] }) : spec.action === 'customer-list' ? ok({ customers: [{ id: 'c1', name: 'Sam' }] }) : save));
});
const updates = () => lensRun.mock.calls.map(([c]) => c).filter((c) => c.action === 'quotes-update');

describe('QuotesPanel draft editing (FIX-trades-004)', () => {
  it('opens a draft and saves it back to the same quote', async () => {
    render(<QuotesPanel />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit draft Deck repair' }));
    fireEvent.change(screen.getByDisplayValue('Deck repair'), { target: { value: 'Deck and rail' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(updates()).toHaveLength(1));
    expect(updates()[0].input).toMatchObject({ id: 'q1', title: 'Deck and rail', customerId: 'c1' });
  });

  it('keeps the edit open and says why a save was refused', async () => {
    save = { data: { ok: false, message: 'Only a draft can be edited.' } };
    render(<QuotesPanel />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit draft Deck repair' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Only a draft can be edited.');
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeInTheDocument();
  });
});
