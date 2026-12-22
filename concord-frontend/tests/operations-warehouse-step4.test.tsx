/// <reference types="@testing-library/jest-dom/vitest" />
// Operations step 4 (dossier B6): the Warehouse tab lists the shared stock,
// can add a SKU, count it and move it, and shows server refusals.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

type Call = { domain: string; action: string; input: Record<string, unknown> };
let items: Array<Record<string, unknown>> = [];
const lensRun = vi.fn(async (c: Call) => {
  if (c.action === 'inventory-list') return { data: { ok: true, result: { items } } };
  if (c.action === 'inventory-add') {
    if (!c.input.sku) return { data: { ok: false, error: 'SKU is required' } };
    items = [{ id: 'i1', sku: c.input.sku, name: c.input.name || c.input.sku, quantity: Number(c.input.quantity) || 0, reorderPoint: 0, bin: c.input.bin || 'Stockroom', category: 'raw_material', weeklyVelocity: null, daysOfStock: null }];
    return { data: { ok: true, result: {} } };
  }
  if (c.action === 'inventory-count') { items = items.map(i => ({ ...i, quantity: Number(c.input.counted) })); return { data: { ok: true, result: {} } }; }
  if (c.action === 'inventory-move') { items = items.map(i => ({ ...i, bin: c.input.bin })); return { data: { ok: true, result: {} } }; }
  throw new Error('unexpected ' + c.action);
});
vi.mock('@/lib/api/client', () => ({ lensRun: (c: Call) => lensRun(c) }));

import { WarehouseInventory } from '@/components/logistics/WarehouseInventory';

beforeEach(() => { items = []; lensRun.mockClear(); });

describe('Warehouse reads and writes the one stock store', () => {
  it('empty state says what to do; add, count and move round-trip', async () => {
    render(<WarehouseInventory />);
    expect(await screen.findByText(/No stock yet/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Add SKU' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add to stock' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('SKU is required');

    fireEvent.change(screen.getByLabelText('SKU'), { target: { value: 'OAK-LEG' } });
    fireEvent.change(screen.getByLabelText('On hand'), { target: { value: '120' } });
    fireEvent.change(screen.getByLabelText('Bin'), { target: { value: 'Rack 2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add to stock' }));
    expect(await screen.findByText('Rack 2')).toBeInTheDocument();
    expect(screen.getByText('120')).toBeInTheDocument();
    expect(screen.queryByText(/NaN/)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Count OAK-LEG' }));
    fireEvent.change(screen.getByLabelText('Counted quantity for OAK-LEG'), { target: { value: '95' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.getByText('95')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Move OAK-LEG' }));
    fireEvent.change(screen.getByLabelText('New bin for OAK-LEG'), { target: { value: 'Aisle 9' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Aisle 9')).toBeInTheDocument();
    expect(lensRun.mock.calls.map(c => c[0].action)).toEqual(expect.arrayContaining(['inventory-add', 'inventory-count', 'inventory-move']));
  });
});
