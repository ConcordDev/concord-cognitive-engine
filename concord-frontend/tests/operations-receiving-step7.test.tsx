/// <reference types="@testing-library/jest-dom/vitest" />
// Operations step 7 (dossier B3, S11): the PO list offers Receive (quantity,
// lot, SKU) instead of a bare Advance to received, and a reorder suggestion
// drafts a PO.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

type Call = { domain: string; action: string; input: Record<string, unknown> };
let po: Record<string, unknown>;
const lensRun = vi.fn(async (...args: unknown[]) => {
  const [domain, action, input] = (typeof args[0] === 'string' ? args : [(args[0] as Call).domain, (args[0] as Call).action, (args[0] as Call).input]) as [string, string, Record<string, unknown>];
  const ok = (result: unknown) => ({ data: { ok: true, result } });
  if (domain !== 'supplychain') throw new Error('unexpected domain ' + domain);
  if (action === 'workOrderList') return ok({ workOrders: po ? [po] : [], byStage: {}, stages: ['requisition', 'approved', 'ordered', 'shipped', 'received', 'closed'], openValue: 0, overdueCount: 0 });
  if (action === 'reorderSuggestions') return ok({ suggestions: po ? [] : [{ sku: 'OAK-LEG', name: 'Oak leg', available: 20, reorderPoint: 100, onOrder: 0, quantity: 80, supplier: 'TEST Supplier', unitCost: 3.5 }] });
  if (action === 'workOrderCreate') {
    po = { id: 'p1', poNumber: 'PO-1000', item: 'Oak leg', sku: input.sku, supplier: 'TEST Supplier', quantity: Number(input.quantity), unitCost: 3.5, totalCost: 280, stage: 'ordered', createdAt: 0, dueAt: 0, receivedQty: 0, overdue: false, progressPct: 40, history: [{ at: 0, stage: 'requisition' }], receipts: [] };
    return ok({ workOrder: po });
  }
  if (action === 'poReceive') {
    if (Number(input.quantity) > 80) return { data: { ok: false, error: 'Only 80 are still to come on PO-1000' } };
    po = { ...po, receivedQty: Number(input.quantity), stage: 'received' };
    return ok({});
  }
  throw new Error('unexpected ' + action);
});
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));

import { SupplyChainPlanner } from '@/components/supplychain/SupplyChainPlanner';

beforeEach(() => { po = undefined as unknown as Record<string, unknown>; lensRun.mockClear(); });

describe('PO workflow receives into stock', () => {
  it('reorder suggestion drafts a PO; Receive asks quantity/lot/SKU, shows refusals, and completes', async () => {
    render(<SupplyChainPlanner />);
    fireEvent.click(await screen.findByRole('button', { name: /purchase|po workflow|orders/i }));
    const order = await screen.findByRole('button', { name: /Order 80 from TEST Supplier/ });
    fireEvent.click(order);
    await screen.findByText('PO-1000');
    const create = lensRun.mock.calls.map((c) => c as unknown[]).find((c) => c[1] === 'workOrderCreate');
    expect((create![2] as Record<string, unknown>).sku).toBe('OAK-LEG');

    expect(screen.queryByRole('button', { name: /advance to next stage/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Receive PO-1000' }));
    fireEvent.change(screen.getByLabelText('Quantity received'), { target: { value: '500' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add to stock' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Only 80 are still to come');
    fireEvent.change(screen.getByLabelText('Quantity received'), { target: { value: '80' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add to stock' }));
    await waitFor(() => expect(screen.getByText(/80 of 80 received/)).toBeInTheDocument());
  });
});
