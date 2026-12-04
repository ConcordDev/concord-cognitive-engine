/// <reference types="@testing-library/jest-dom/vitest" />
// Pin for logistics-013 (Pair 3 batch 1, Review 5 filing): the lens
// header figures (dashboard summary) moved only on navigation — the
// page refetched the summary on view switches, but a mutation inside
// the active view left the header stale for the whole session. Panels
// whose data feeds the summary now report mutations through
// onDataChanged, which the page wires to the summary refetch. This pin
// drives the heaviest feeder panel (Shipments): a create must fire the
// callback. On the pristine panel the prop does not exist and the spy
// never fires.
//
// Run: ./node_modules/.bin/vitest run tests/logistics-header-refresh-013.test.tsx

import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const lensRun = vi.fn(async (req: { action?: string }) => {
  if (req?.action === 'shipments-list') return { data: { ok: true, result: { shipments: [] }, error: null } };
  return { data: { ok: true, result: {}, error: null } };
});
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
vi.mock('next/dynamic', () => ({ default: () => () => null }));

import { ShipmentsPanel } from '@/components/logistics/ShipmentsPanel';

describe('logistics-013 — in-session mutations report to the header summary', () => {
  it('creating a shipment fires onDataChanged', async () => {
    const onDataChanged = vi.fn();
    render(<ShipmentsPanel onDataChanged={onDataChanged} />);
    fireEvent.click(screen.getByRole('button', { name: /^add$/i }));
    fireEvent.change(screen.getByPlaceholderText('Origin'), { target: { value: 'Poughkeepsie' } });
    fireEvent.change(screen.getByPlaceholderText('Destination'), { target: { value: 'Albany' } });
    // The merged form also carries FIX-logistics-006 (shipped on main):
    // a blank weight is refused by name before the create runs, so the
    // fixture supplies one.
    fireEvent.change(screen.getByPlaceholderText('Weight lbs'), { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: /^create$/i }));
    await vi.waitFor(() => expect(onDataChanged).toHaveBeenCalled());
  });
});
