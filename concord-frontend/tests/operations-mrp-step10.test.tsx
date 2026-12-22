/// <reference types="@testing-library/jest-dom/vitest" />
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const calls: { domain: string; action: string; input: Record<string, unknown> }[] = [];
const post = vi.fn(async (_url: string, body: { domain: string; action: string; input: Record<string, unknown> }) => {
  calls.push(body);
  if (body.action === 'mrp-run') return { data: { ok: true, result: {
    openOrders: 1, covered: [], skipped: [{ order: 'WO-1002', product: 'MYSTERY', reason: 'MYSTERY has no saved BOM' }],
    method: 'Gross need = open work orders x saved BOMs. No demand forecast is used.',
    suggestions: [{ sku: 'OAK-LEG', gross: 200, onHand: 120, onOrder: 30, quantity: 50, forOrders: ['WO-1001'], supplier: 'TEST Supplier', unitCost: 3.5, leadTimeDays: 10, leadTimeSource: 'last purchase order', needBy: '2027-03-01', orderBy: '2027-02-19', late: false }],
  } } };
  return { data: { ok: true, result: {} } };
});
vi.mock('@/lib/api/client', () => ({ api: { post: (...a: [string, never]) => post(...a) } }));

import MrpPanel from '@/components/manufacturing/MrpPanel';

beforeEach(() => { calls.length = 0; post.mockClear(); });

describe('Plan tab', () => {
  it('shows the server numbers, names skipped orders, and drafts a PO with the lead time', async () => {
    render(<MrpPanel />);
    expect(await screen.findByText('OAK-LEG')).toBeInTheDocument();
    expect(screen.getByText('50')).toBeInTheDocument();
    expect(screen.getByText(/10 days, last purchase order/)).toBeInTheDocument();
    expect(screen.getByText(/WO-1002 \(MYSTERY\) was left out: MYSTERY has no saved BOM/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Order 50 OAK-LEG' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Requisition drafted for 50 OAK-LEG'));
    const c = calls.find((x) => x.action === 'workOrderCreate')!;
    expect(c.domain).toBe('supplychain');
    expect(c.input).toMatchObject({ sku: 'OAK-LEG', quantity: 50, supplier: 'TEST Supplier', leadTimeDays: 10 });
  });
});
