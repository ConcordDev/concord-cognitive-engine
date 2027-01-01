/**
 * Retail, low stock: each product shows its own reorder point and where it came
 * from, changing the default asks the server again, and a failed read never
 * claims everything is stocked.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const retail = vi.fn();
vi.mock('@/components/retail/app/retailApi', () => ({ retail: (...a: unknown[]) => retail(...a), money: (n: number) => `$${n.toFixed(2)}` }));

import { LowStockView } from '@/components/retail/app/LowStockView';

const answer = (lowStock: unknown[]) => retail.mockResolvedValue({ ok: true, result: { lowStock } });
beforeEach(() => { retail.mockReset(); });
afterEach(cleanup);

describe('low stock', () => {
  it('shows each reorder point and whether it is the product’s own or the default', async () => {
    answer([
      { sku: 'MUG', name: 'Mug', price: 12, stock: 0, reorderPoint: 18, reorderBasis: 'lead_time', reorderFormula: '2 a day × 7 days + 4', reorderLeadUnits: 14, reorderSafetyUnits: 4 },
      { sku: 'TEE', name: 'Tee', price: 20, stock: 5, atThreshold: true },
    ]);
    render(<LowStockView onEditCatalog={() => {}} />);
    const mug = (await screen.findByText('Mug')).closest('tr')!;
    expect(within(mug).getByTitle('2 a day × 7 days + 4').textContent).toBe('18(14 for lead time + 4 safety)');
    expect(within(mug).getByText('out')).toBeTruthy();
    const tee = screen.getByText('Tee').closest('tr')!;
    expect(within(tee).getByTitle(/Default reorder point/).textContent).toBe('5(default)');
    expect(within(tee).getByText('5 · at point')).toBeTruthy();
    expect(screen.getByText('2 products at or below')).toBeTruthy();
  });

  it('asks again when the default changes, and keeps it between 1 and 999', async () => {
    answer([]);
    render(<LowStockView onEditCatalog={() => {}} />);
    expect(await screen.findByText('Everything is stocked above its reorder point.')).toBeTruthy();
    expect(retail).toHaveBeenLastCalledWith('low-stock', { threshold: 5 });
    const box = screen.getByLabelText('Default reorder point');
    fireEvent.change(box, { target: { value: '5000' } });
    await waitFor(() => expect(retail).toHaveBeenLastCalledWith('low-stock', { threshold: 999 }));
    fireEvent.change(box, { target: { value: '-3' } });
    await waitFor(() => expect(retail).toHaveBeenLastCalledWith('low-stock', { threshold: 1 }));
    await screen.findByText(/Everything is stocked/);
  });

  it('a failed read shows the reason and does not claim everything is stocked', async () => {
    retail.mockResolvedValue({ ok: false, error: 'Sign in to see your stock.' });
    render(<LowStockView onEditCatalog={() => {}} />);
    expect((await screen.findByRole('alert')).textContent).toBe('Sign in to see your stock.');
    expect(screen.queryByText(/Everything is stocked/)).toBeNull();
    expect(screen.queryByText(/at or below/)).toBeNull();
  });

  it('opens the catalog to edit stock', async () => {
    answer([]);
    const open = vi.fn();
    render(<LowStockView onEditCatalog={open} />);
    fireEvent.click(screen.getByText('Edit stock in Catalog →'));
    expect(open).toHaveBeenCalledOnce();
    await screen.findByText(/Everything is stocked/);
  });
});
