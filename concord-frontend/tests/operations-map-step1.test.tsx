/// <reference types="@testing-library/jest-dom/vitest" />
// Operations step 1 (dossier B4, B7): a saved shipment must not crash the
// page in a browser without WebGL2, and the Tracker row must show the
// cities the server actually stores (origin/destination).
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const shipment = { id: 's1', trackingNumber: null, reference: 'SH-1', origin: 'Austin, TX', destination: 'Boston, MA', status: 'label_created', mode: 'parcel', carrier: 'Other', events: [] };
const lensRun = vi.fn(async () => ({ data: { ok: true, result: { shipments: [shipment], trackingConfigured: false }, error: null } }));
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
vi.mock('maplibre-gl/dist/maplibre-gl.css', () => ({}));
const MapCtor = vi.fn(() => { throw new Error('Failed to initialize WebGL'); });
vi.mock('maplibre-gl', () => ({ Map: MapCtor, Marker: vi.fn(), Popup: vi.fn() }));

import { ShipmentsPanel } from '@/components/logistics/ShipmentsPanel';
import { ShipmentTracker } from '@/components/logistics/ShipmentTracker';

describe('Operations step 1', () => {
  it('shipment list stays visible when the map cannot start (no WebGL2)', async () => {
    render(<ShipmentsPanel />);
    expect(await screen.findByText(/map needs webgl/i)).toBeInTheDocument();
    expect(screen.getByText(/Austin, TX/)).toBeInTheDocument();
    expect(MapCtor).not.toHaveBeenCalled(); // jsdom has no webgl2, so the check stops it first
  });

  it('a map that throws on start (WebGL reported but broken) also leaves the list', async () => {
    const spy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as never);
    render(<ShipmentsPanel />);
    expect(await screen.findByText(/map needs webgl/i)).toBeInTheDocument();
    expect(MapCtor).toHaveBeenCalled();
    expect(screen.getByText(/Austin, TX/)).toBeInTheDocument();
    spy.mockRestore();
  });

  it('tracker row shows both cities from a server-shaped record', async () => {
    render(<ShipmentTracker />);
    expect(await screen.findByText(/Austin, TX → Boston, MA/)).toBeInTheDocument();
  });
});
