// Landscaping F8 pin — delete controls exist with named
// two-step confirmations: bed delete names its cascade,
// planting and care rows carry delete controls, and the
// invoice card carries a named delete.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, fireEvent, screen, waitFor, cleanup } from '@testing-library/react';
import React from 'react';

afterEach(() => cleanup());

const bed = {
  id: 'bed1',
  name: 'Front bed',
  sizeSqft: 600,
  sunExposure: 'full',
  soilType: 'loam',
  plantings: [{ id: 'plt1', plant: 'Lavender', quantity: 3, plantedDate: '2026-04-01', status: 'growing' }],
  careLog: [{ id: 'care1', kind: 'pest_treat', date: '2026-04-02', notes: '' }],
  plantingCount: 1,
  careCount: 1,
};

const invoice = {
  id: 'inv1',
  number: 'INV-0001',
  status: 'draft',
  client: 'Jane Doe',
  project: 'Front yard',
  lineItems: [],
  subtotal: 500,
  overhead: 75,
  margin: 115,
  tax: 0,
  total: 690,
  amountPaid: 0,
  payments: [],
};

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (_domain: string, action: string) => {
    if (action === 'bed-list') return { data: { ok: true, result: { beds: [bed] } } };
    if (action === 'landscaping-dashboard')
      return { data: { ok: true, result: { beds: 1, totalSqft: 600, plantings: 1, careEvents: 1 } } };
    if (action === 'invoice-list')
      return {
        data: {
          ok: true,
          result: { invoices: [invoice], draftCount: 1, sentCount: 0, acceptedCount: 0, paidCount: 0, outstanding: 690, collected: 0 },
        },
      };
    return { data: { ok: true, result: {} } };
  }),
}));

vi.mock('@/components/viz', () => ({ ChartKit: () => null, TimelineView: () => null }));
vi.mock('next/image', () => ({ default: () => null }));
vi.mock('@/components/landscaping/ClientAutocomplete', () => ({ ClientAutocomplete: () => null }));

import { GardenBeds } from '@/components/landscaping/GardenBeds';
import { GardenStudio } from '@/components/landscaping/GardenStudio';

describe('landscaping delete controls', () => {
  it('bed delete arms a confirmation naming the cascade', async () => {
    const { container } = render(<GardenBeds />);
    await waitFor(() => expect(screen.getByText('Front bed')).toBeTruthy());
    fireEvent.click(screen.getByLabelText('Delete bed Front bed'));
    await waitFor(() => expect(container.textContent).toContain('1 plantings and 1 care entries'));
  });

  it('planting and care rows carry delete controls', async () => {
    render(<GardenBeds />);
    await waitFor(() => expect(screen.getByText('Front bed')).toBeTruthy());
    fireEvent.click(screen.getByText('Front bed'));
    expect(screen.getByLabelText('Delete planting Lavender')).toBeTruthy();
    expect(screen.getByLabelText('Delete care entry pest_treat')).toBeTruthy();
  });

  it('invoice card carries a named delete control', async () => {
    render(<GardenStudio />);
    fireEvent.click(screen.getByRole('button', { name: /Invoices/ }));
    await waitFor(() => expect(screen.getByText('INV-0001')).toBeTruthy());
    fireEvent.click(screen.getByText('INV-0001'));
    expect(screen.getByLabelText('Delete invoice INV-0001')).toBeTruthy();
  });
});
