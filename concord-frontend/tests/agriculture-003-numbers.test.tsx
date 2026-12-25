/**
 * FIX-agriculture-003 — the Nov 10 sweep (76cac608a) cured the
 * FarmWorkbench/PassesPanel surfaces, but this Records editor — the
 * surface the Dec 8 re-walk used — validated only the name (and Crop
 * yield). A non-positive acreage and negative harvest quantity/price
 * sailed through to the generic create and were stored with no
 * message. The editor now refuses them with named messages. A blank
 * number is 'not provided' and stays allowed; only a present-but-
 * invalid value refuses. Quantity and price refuse only when negative
 * (0 is a legitimate zero harvest / free price); acreage must be
 * greater than 0, matching the field-create server rule.
 * Modelled on agriculture-007-filter-relevance's harness.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';
import React from 'react';

afterEach(() => cleanup());

const stores = vi.hoisted(() => ({ created: [] as Array<Record<string, unknown>> }));

vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({
    items: [],
    isLoading: false, isError: false, error: null, isSeeding: false,
    refetch: vi.fn(),
    create: vi.fn(async (input: Record<string, unknown>) => { stores.created.push(input); return {}; }),
    update: vi.fn(async () => ({})), remove: vi.fn(async () => ({})),
  }),
}));
vi.mock('@/lib/hooks/useDensity', () => ({ useDensity: () => ({ tokens: { gapPx: 16 } }) }));
vi.mock('@/components/agriculture/FarmDeskContext', () => ({
  useFarmDesk: () => ({ handleAction: vi.fn() }),
}));
vi.mock('@/components/ui/DensityToggle', () => ({ DensityToggle: () => null }));
vi.mock('@/components/common/EmptyState', () => ({ ErrorState: () => null }));

import { RecordsPanel } from '@/components/agriculture/RecordsPanel';

function openDialog(kind: 'fields' | 'harvest', newLabel: string) {
  stores.created = [];
  render(<RecordsPanel kind={kind} />);
  fireEvent.click(screen.getByRole('button', { name: newLabel }));
  return screen.getByRole('dialog');
}

describe('agriculture record numbers (FIX-agriculture-003)', () => {
  it('acreage -5 speaks instead of creating with no message', async () => {
    const dialog = openDialog('fields', 'New Field');
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'QA-AG003-NEG' } });
    fireEvent.change(within(dialog).getByLabelText('Acreage'), { target: { value: '-5' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeNull());
    expect(screen.queryByRole('alert')?.textContent).toMatch(/Acreage must be a number greater than 0/);
    expect(stores.created).toHaveLength(0);
  });

  it('acreage 0 speaks instead of creating with no message', async () => {
    const dialog = openDialog('fields', 'New Field');
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'QA-AG003-ZERO' } });
    fireEvent.change(within(dialog).getByLabelText('Acreage'), { target: { value: '0' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeNull());
    expect(screen.queryByRole('alert')?.textContent).toMatch(/Acreage must be a number greater than 0/);
    expect(stores.created).toHaveLength(0);
  });

  it('soil pH 15 speaks instead of saving an impossible soil', async () => {
    const dialog = openDialog('fields', 'New Field');
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'QA-AG-PH15' } });
    fireEvent.change(within(dialog).getByLabelText('pH Level'), { target: { value: '15' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeNull());
    expect(screen.queryByRole('alert')?.textContent).toMatch(/Soil pH must be between 3 and 10/);
    expect(stores.created).toHaveLength(0);
  });

  it('harvest quantity -5 and price -2 speak instead of creating with no message', async () => {
    const dialog = openDialog('harvest', 'New Harvest');
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'QA-AG003-HARVEST' } });
    fireEvent.change(within(dialog).getByLabelText('Crop'), { target: { value: 'Corn' } });
    fireEvent.change(within(dialog).getByLabelText('Field'), { target: { value: 'QA-AG003-NEG' } });
    fireEvent.change(within(dialog).getByLabelText('Quantity'), { target: { value: '-5' } });
    fireEvent.change(within(dialog).getByLabelText('Price / Unit ($)'), { target: { value: '-2' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeNull());
    expect(screen.queryByRole('alert')?.textContent).toMatch(/Quantity must be a number/);
    expect(stores.created).toHaveLength(0);
  });

  it('harvest price -2 alone speaks with the price message', async () => {
    const dialog = openDialog('harvest', 'New Harvest');
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'QA-AG003-HARVEST' } });
    fireEvent.change(within(dialog).getByLabelText('Crop'), { target: { value: 'Corn' } });
    fireEvent.change(within(dialog).getByLabelText('Quantity'), { target: { value: '5' } });
    fireEvent.change(within(dialog).getByLabelText('Price / Unit ($)'), { target: { value: '-2' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeNull());
    expect(screen.queryByRole('alert')?.textContent).toMatch(/Price must be a number/);
    expect(stores.created).toHaveLength(0);
  });

  it('valid numbers still create, and zero quantity / zero price stay allowed', async () => {
    const fieldDialog = openDialog('fields', 'New Field');
    fireEvent.change(within(fieldDialog).getByLabelText('Name'), { target: { value: 'Good Field' } });
    fireEvent.change(within(fieldDialog).getByLabelText('Acreage'), { target: { value: '40' } });
    fireEvent.click(within(fieldDialog).getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(stores.created).toHaveLength(1));
    expect(((stores.created[0] as { data: { acreage: number } }).data.acreage)).toBe(40);
    expect(screen.queryByRole('alert')).toBeNull();

    // openDialog resets the store, so the harvest create is the
    // first entry in this half of the test.
    const harvestDialog = openDialog('harvest', 'New Harvest');
    fireEvent.change(within(harvestDialog).getByLabelText('Name'), { target: { value: 'Zero Harvest' } });
    fireEvent.change(within(harvestDialog).getByLabelText('Crop'), { target: { value: 'Corn' } });
    fireEvent.change(within(harvestDialog).getByLabelText('Quantity'), { target: { value: '0' } });
    fireEvent.change(within(harvestDialog).getByLabelText('Price / Unit ($)'), { target: { value: '0' } });
    fireEvent.click(within(harvestDialog).getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(stores.created).toHaveLength(1));
    expect(((stores.created[0] as { data: { quantity: number; pricePerUnit: number } }).data.quantity)).toBe(0);
    expect(((stores.created[0] as { data: { quantity: number; pricePerUnit: number } }).data.pricePerUnit)).toBe(0);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
