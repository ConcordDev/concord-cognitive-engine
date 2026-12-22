/// <reference types="@testing-library/jest-dom/vitest" />
// Operations step 8: shipments from the shared store. Inbound picks a PO from
// a list; outbound stock lines come from stock and a Ship button takes the
// stock off; server refusals are shown, not swallowed.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

type Call = { domain: string; action: string; input: Record<string, unknown> };
let shipments: Record<string, unknown>[] = [];
const lensRun = vi.fn(async (a: Call) => {
  const ok = (result: unknown) => ({ data: { ok: true, result } });
  if (a.action === 'shipments-list') return ok({ shipments });
  if (a.action === 'inventory-list') return ok({ items: [{ sku: 'STOOL', name: 'Oak stool', onHand: 30 }] });
  if (a.action === 'workOrderList') return ok({ workOrders: [{ id: 'p1', poNumber: 'PO-1000', item: 'Oak leg', supplier: 'TEST Supplier', quantity: 200, receivedQty: 0, sku: 'OAK-LEG', stage: 'ordered' }] });
  if (a.action === 'shipments-create') {
    shipments = [{ id: 's1', reference: 'SH-1001', origin: String(a.input.origin), destination: String(a.input.destination), mode: 'parcel', weightLbs: 5, serviceLevel: 'standard', status: 'label_created', direction: a.input.direction, stockMoved: false, items: a.input.items, carrierId: '', trackingNumber: null, estimatedDelivery: null, actualDelivery: null }];
    return ok({ shipment: shipments[0] });
  }
  if (a.action === 'shipments-dispatch') return { data: { ok: false, error: 'insufficient_stock', message: 'Not enough stock to ship SH-1001: STOOL (need 50, 30 free).' } };
  return ok({});
});
vi.mock('@/lib/api/client', () => ({ lensRun: (a: Call) => lensRun(a) }));
vi.mock('next/dynamic', () => ({ default: () => () => null }));

import { ShipmentsPanel } from '@/components/logistics/ShipmentsPanel';

beforeEach(() => { shipments = []; lensRun.mockClear(); });

describe('shared shipments', () => {
  it('inbound: picking a PO fills the supplier and items, and the create call names the PO', async () => {
    render(<ShipmentsPanel />);
    fireEvent.click(screen.getByRole('button', { name: /^add$/i }));
    fireEvent.change(screen.getByLabelText('Direction'), { target: { value: 'inbound' } });
    await screen.findByRole('option', { name: /PO-1000/ });
    fireEvent.change(screen.getByLabelText('Purchase order'), { target: { value: 'PO-1000' } });
    expect(screen.getByPlaceholderText('Origin')).toHaveValue('TEST Supplier');
    expect(screen.getByLabelText('Item quantity')).toHaveValue(200);
    fireEvent.change(screen.getByPlaceholderText('Destination'), { target: { value: 'Workshop' } });
    fireEvent.change(screen.getByPlaceholderText('Weight lbs'), { target: { value: '300' } });
    fireEvent.click(screen.getByRole('button', { name: /^create$/i }));
    await waitFor(() => {
      const c = lensRun.mock.calls.map((x) => x[0]).find((x) => x.action === 'shipments-create')!;
      expect(c.input.direction).toBe('inbound');
      expect(c.input.poNumber).toBe('PO-1000');
      expect((c.input.items as { sku: string }[])[0].sku).toBe('OAK-LEG');
    });
  });

  it('outbound: a stock line, then Ship shows the server refusal', async () => {
    shipments = [{ id: 's1', reference: 'SH-1001', origin: 'W', destination: 'C', mode: 'parcel', weightLbs: 5, serviceLevel: 'standard', status: 'label_created', direction: 'outbound', stockMoved: false, items: [{ sku: 'STOOL', description: 'Oak stool', quantity: 50 }], carrierId: '', trackingNumber: null, estimatedDelivery: null, actualDelivery: null }];
    render(<ShipmentsPanel />);
    fireEvent.click(await screen.findByRole('button', { name: 'Ship SH-1001' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Not enough stock to ship SH-1001');
  });
});
