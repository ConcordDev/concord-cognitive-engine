/// <reference types="@testing-library/jest-dom/vitest" />
// Pin for logistics-007 (Pair 3 batch 1, Review 5 filing): the Proof of
// Delivery selector excluded every delivered shipment
// (items.filter(x => x.status !== 'delivered')), so a shipment that
// reached "delivered" through the status flow — the normal case, where
// the paperwork follows the delivery — could never be offered a POD.
// delivery-confirm itself imposes no status precondition. The selector
// now offers every shipment that does not already carry a POD.
//
// Run: ./node_modules/.bin/vitest run tests/logistics-pod-selector-007.test.tsx

import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const SHIPMENTS = [
  { id: 's1', trackingNumber: 'TRK-PENDING', origin: 'A', destination: 'Dest Pending', status: 'in_transit', podId: null },
  { id: 's2', trackingNumber: 'TRK-DELIVERED-NOPOD', origin: 'B', destination: 'Dest NoPod', status: 'delivered', podId: null },
  { id: 's3', trackingNumber: 'TRK-DELIVERED-PODDED', origin: 'C', destination: 'Dest Podded', status: 'delivered', podId: 'pod_1' },
];
const lensRun = vi.fn(async (req: { action?: string }) => {
  if (req?.action === 'pods-list') return { data: { ok: true, result: { pods: [] }, error: null } };
  if (req?.action === 'shipments-list') return { data: { ok: true, result: { shipments: SHIPMENTS }, error: null } };
  return { data: { ok: true, result: {}, error: null } };
});
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));

import { DeliveryProofPanel } from '@/components/logistics/DeliveryProofPanel';

describe('logistics-007 — POD selector offers delivered shipments that lack a POD', () => {
  it('lists the delivered-without-POD and pending shipments, not the one already PODded', async () => {
    render(<DeliveryProofPanel />);
    const option = await screen.findByRole('option', { name: /TRK-DELIVERED-NOPOD/ });
    expect(option).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /TRK-PENDING/ })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /TRK-DELIVERED-PODDED/ })).not.toBeInTheDocument();
  });
});
