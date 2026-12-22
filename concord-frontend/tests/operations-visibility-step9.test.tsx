/// <reference types="@testing-library/jest-dom/vitest" />
// Operations step 9: Visibility picks a shipment from a list (no typed ids) and
// a track starts without typing coordinates; the tracker says who set a status.
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

type Call = { domain: string; action: string; input: Record<string, unknown> };
const ship = (over = {}) => ({ id: 's1', reference: 'SH-1001', origin: 'Hull', destination: 'Leeds', status: 'in_transit', carrier: 'UPS', events: [], ...over });
const lensRun = vi.fn(async (...args: unknown[]) => {
  const a = (typeof args[0] === 'string' ? { domain: args[0], action: args[1], input: args[2] } : args[0]) as Call;
  const ok = (result: unknown) => ({ data: { ok: true, result } });
  if (a.action === 'shipments-list') return ok({ shipments: [ship({ statusByHand: false })], trackingConfigured: true });
  if (a.action === 'gps-track-get') return ok({ tracks: [] });
  if (a.action === 'gps-track-from-shipment') return ok({ track: {} });
  return ok({});
});
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('@/components/common/MapView', () => ({ MapView: () => null, default: () => null }));

import { ShipmentPicker } from '@/components/logistics/ShipmentPicker';
import { ShipmentTracker } from '@/components/logistics/ShipmentTracker';

describe('Visibility picks shipments from a list', () => {
  it('the picker lists saved shipments and hands back the id', async () => {
    const onChange = vi.fn();
    render(<ShipmentPicker value="" onChange={onChange} />);
    await screen.findByRole('option', { name: /SH-1001 · Hull to Leeds · in transit/ });
    fireEvent.change(screen.getByLabelText('Shipment'), { target: { value: 's1' } });
    expect(onChange).toHaveBeenCalledWith('s1');
  });
  it('says so when there are no shipments', async () => {
    lensRun.mockImplementationOnce(async () => ({ data: { ok: true, result: { shipments: [] } } }));
    render(<ShipmentPicker value="" onChange={() => {}} />);
    await screen.findByRole('option', { name: /No shipments yet/ });
  });
  it('the tracker shows whether a status came from the carrier', async () => {
    render(<ShipmentTracker />);
    await waitFor(() => expect(screen.getByText('from carrier')).toBeInTheDocument());
  });
});
