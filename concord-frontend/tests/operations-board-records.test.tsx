// Operations board records: people by name, money to the cent, dates to the
// minute, and a purchase order or stock line can be deleted after a confirm.
import React from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
import { BoardView } from '@/components/operations/BoardView';

const PO = {
  id: 'wo1', poNumber: 'PO-1011', item: 'Oak boards', quantity: 10, receivedQty: 0, stage: 'requisition', supplier: 'Mill Co', totalCost: 12,
  dueAt: Date.parse('2027-01-08T13:27:05Z'),
  history: [{ at: Date.parse('2027-01-01T10:00:00Z'), stage: 'requisition', byName: 'you' }],
};
const calls = (action: string) => lensRun.mock.calls.filter((c) => c[0]?.action === action).map((c) => c[0].input);
beforeEach(() => {
  lensRun.mockReset();
  lensRun.mockImplementation(async (spec: { action: string }) => {
    if (spec.action === 'workOrderList') return { data: { ok: true, result: { workOrders: calls('workOrderDelete').length ? [] : [PO] } } };
    if (spec.action === 'inventory-list') return { data: { ok: true, result: { items: [{ id: 'i1', sku: 'OAK-1', name: 'Oak', quantity: 4, allocated: 0, available: 4, reorderPoint: 0, bin: 'A', unitCost: 3.5 }] } } };
    if (spec.action === 'inventory-delete') return { data: { ok: true, result: { ok: false, error: 'That stock line could not be deleted.' } } };
    return { data: { ok: true, result: {} } };
  });
});

describe('Operations board records', () => {
  it('shows names, cents and minutes, never an account id or seconds', async () => {
    render(<BoardView kind="buy" />);
    fireEvent.click(await screen.findByText('PO-1011'));
    const drawer = screen.getByRole('complementary', { name: 'PO-1011 record' });
    expect(drawer.textContent).toContain('12.00');
    expect(drawer.textContent).toMatch(/requisition .* by you/);
    expect(drawer.textContent).not.toMatch(/:05\b/);
  });
  it('deletes a purchase order only after a confirm', async () => {
    render(<BoardView kind="buy" />);
    fireEvent.click(await screen.findByText('PO-1011'));
    fireEvent.click(screen.getByRole('button', { name: 'Delete PO-1011' }));
    expect(calls('workOrderDelete')).toHaveLength(0);
    fireEvent.click(within(screen.getByRole('group', { name: 'Delete PO-1011?' })).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(calls('workOrderDelete')[0]).toEqual({ workOrderId: 'wo1' }));
    await waitFor(() => expect(screen.queryByText('PO-1011')).toBeNull());
  });
  it('a refused stock delete says so', async () => {
    render(<BoardView kind="stock" />);
    fireEvent.click(await screen.findByText('OAK-1'));
    fireEvent.click(screen.getByRole('button', { name: 'Delete OAK-1' }));
    fireEvent.click(within(screen.getByRole('group', { name: 'Delete OAK-1?' })).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be deleted');
  });
});
