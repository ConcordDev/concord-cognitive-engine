/// <reference types="@testing-library/jest-dom/vitest" />
// Operations step 6 (dossier B2, S6, S7): the work order form offers saved
// products, clears fully and refocuses; recording production shows what stock
// moved or why it was refused; Release reserves components.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

type Body = { action: string; input: Record<string, unknown> };
let orders: Array<Record<string, unknown>> = [];
const post = vi.fn(async (_u: string, b: Body) => {
  const ok = (result: unknown) => ({ data: { ok: true, result } });
  switch (b.action) {
    case 'bom-list': return ok({ boms: [{ product: 'STOOL' }] });
    case 'work-orders': return ok({ orders, notes: null });
    case 'work-order-create':
      orders = [{ id: 'wo_1', number: 'WO-1001', product: b.input.product, quantity: 50, quantityProduced: 0, priority: b.input.priority, status: 'queued', dueDate: null, released: false }];
      return ok({ order: orders[0] });
    case 'work-order-release':
      orders = orders.map(o => ({ ...o, released: true }));
      return ok({ order: orders[0] });
    case 'work-order-update':
      if (Number(b.input.quantityProduced) === 50) return { data: { ok: false, error: 'Not enough stock to record 50 made: OAK-LEG needs 200, 120 on hand' } };
      orders = orders.map(o => ({ ...o, quantityProduced: Number(b.input.quantityProduced), status: 'in_progress' }));
      return ok({ order: orders[0], stock: { consumed: { 'OAK-LEG': 40 }, produced: { sku: 'STOOL', quantity: 10 } } });
    default: throw new Error('unexpected ' + b.action);
  }
});
vi.mock('@/lib/api/client', () => ({ api: { post: (...a: [string, Body]) => post(...a) } }));

import { WorkOrderBoard } from '@/components/manufacturing/WorkOrderBoard';

beforeEach(() => { orders = []; post.mockClear(); });

describe('work orders that use stock', () => {
  it('offers saved products, clears the form fully, focuses Product, releases, and reports stock use and refusals', async () => {
    const { container } = render(<WorkOrderBoard />);
    await waitFor(() => expect(container.querySelector('#manufacturing-products option[value="STOOL"]')).not.toBeNull());

    fireEvent.change(screen.getByLabelText('Product'), { target: { value: 'STOOL' } });
    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '50' } });
    fireEvent.change(screen.getByLabelText('Due date'), { target: { value: '2027-01-05' } });
    fireEvent.change(screen.getByLabelText('Priority'), { target: { value: 'urgent' } });
    fireEvent.click(screen.getByRole('button', { name: /create|add/i }));
    await screen.findByText('WO-1001');
    expect((screen.getByLabelText('Due date') as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText('Priority') as HTMLSelectElement).value).toBe('medium');
    expect(document.activeElement).toBe(screen.getByLabelText('Product'));

    fireEvent.click(screen.getByRole('button', { name: 'Release WO-1001' }));
    expect(await screen.findByText(/WO-1001 released/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Release WO-1001' })).toBeNull();

    fireEvent.change(screen.getByLabelText('Produced quantity WO-1001'), { target: { value: '50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record production WO-1001' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('OAK-LEG needs 200, 120 on hand');

    fireEvent.change(screen.getByLabelText('Produced quantity WO-1001'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record production WO-1001' }));
    expect(await screen.findByText(/Used 40 OAK-LEG; made 10 STOOL/)).toBeInTheDocument();
  });
});
