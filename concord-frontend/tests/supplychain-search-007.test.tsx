// §6-flagged fixer-authored gate for FIX-supplychain-007 (B6).
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (_d: string, action: string) => {
    if (action === 'shipmentList') return { data: { ok: true, result: { shipments: [{ id: 's1', reference: 'REF-1', carrier: 'DHL', origin: 'A', destination: 'B', status: 'in_transit', plannedEtaDays: 3, value: 10, route: [], checkpoints: [] }], inTransit: 1, delivered: 0, delayed: 0 } } };
    if (action === 'scenarioList') return { data: { ok: true, result: { scenarios: [{ id: 'sc1', name: 'Port strike', disruption: 'port_closure', resilient: true, recommendation: 'Hold', options: [] }] } } };
    if (action === 'workOrderList') return { data: { ok: true, result: { workOrders: [{ id: 'w1', poNumber: 'PO-1', item: 'Widgets', supplier: 'Acme', quantity: 2, unitCost: 3, totalCost: 6, stage: 'ordered', createdAt: 1, dueAt: 2, receivedQty: 0, overdue: false, progressPct: 0, history: [] }], openValue: 5, overdueCount: 0, byStage: { ordered: 1 }, stages: ['ordered'] } } };
    return { data: { ok: true, result: {} } };
  }),
}));

import { SupplyChainPlanner } from '@/components/supplychain/SupplyChainPlanner';

describe('FIX-supplychain-007 search fields present with one item', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('shipments, scenarios and purchase orders each show search', async () => {
    render(<SupplyChainPlanner />);
    expect(await screen.findByLabelText('Search shipments')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /scenario/i }));
    expect(await screen.findByLabelText('Search scenarios')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /PO workflow/i }));
    await waitFor(() => expect(screen.getByLabelText('Search purchase orders')).toBeTruthy());
  });
});
