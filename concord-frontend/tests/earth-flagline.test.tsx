/// <reference types="@testing-library/jest-dom/vitest" />
// Earth Flag Line pins: honest empty (no California/ZIP defaults, no seeded
// places), rooms in one nav only, untied draft until the server confirms,
// and MapView's list fallback when WebGL is unavailable (blocker 1).
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

const state = vi.hoisted(() => ({
  places: [] as unknown[],
  visits: [] as unknown[],
  createPlace: vi.fn(async () => ({ artifact: { id: 'p1' } })),
  createVisit: vi.fn(async () => ({ artifact: { id: 'v1' } })),
}));

vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: (_domain: string, type: string) => ({
    items: type === 'Site' ? state.places : state.visits,
    isLoading: false,
    create: type === 'Site' ? state.createPlace : state.createVisit,
    update: vi.fn(async () => ({})),
    remove: vi.fn(async () => ({})),
  }),
}));
vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async () => ({ data: { ok: false, result: null, error: 'offline in test' } })),
}));
vi.mock('maplibre-gl/dist/maplibre-gl.css', () => ({}));
vi.mock('maplibre-gl', () => ({
  Map: vi.fn(() => { throw new Error('WebGL2 is required'); }),
  Marker: vi.fn(), Popup: vi.fn(), NavigationControl: vi.fn(),
}));
vi.mock('@/lib/maplibre/webgl', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/maplibre/webgl')>()),
  hasWebGL2: () => false,
}));

import FlagLine from '@/components/environment/FlagLine';
import MapView from '@/components/common/MapView';

beforeEach(() => {
  state.places = []; state.visits = [];
  state.createPlace.mockClear(); state.createVisit.mockClear();
  localStorage.clear();
});

describe('Earth Flag Line', () => {
  it('opens honest-empty: no default place, no California, no invented readings', () => {
    render(<FlagLine />);
    expect(screen.getByText(/No place chosen yet/)).toBeInTheDocument();
    expect(screen.getByText(/No flagged places yet/)).toBeInTheDocument();
    expect(screen.queryByText(/94110|Ridge Hollow|Transect A/)).not.toBeInTheDocument();
    expect(screen.getByText(/No reading yet — choose a place first/)).toBeInTheDocument();
  });

  it('rooms live in one nav only', () => {
    render(<FlagLine />);
    for (const room of ['Map', 'Places', 'Field Log', 'Kits', 'Monitoring']) {
      expect(screen.getAllByRole('button', { name: new RegExp(`^${room}$`) })).toHaveLength(1);
    }
  });

  it('creates a place with only a name — coordinates stay absent, not defaulted', async () => {
    render(<FlagLine />);
    fireEvent.click(screen.getByRole('button', { name: /^Places$/ }));
    fireEvent.change(screen.getByLabelText('Place name'), { target: { value: 'TEST creek' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save place' }));
    await waitFor(() => expect(state.createPlace).toHaveBeenCalled());
    const arg = state.createPlace.mock.calls[0][0] as { data: Record<string, unknown> };
    expect(arg.data.name).toBe('TEST creek');
    expect(arg.data.lat).toBeNull();
    expect(arg.data.lon).toBeNull();
    expect(await screen.findByText(/Place saved on the server/)).toBeInTheDocument();
  });

  it('draft is an untied strip; tape ties only after server confirms the visit', async () => {
    state.places = [{
      id: 'p1', title: 'TEST creek', ownerId: 'u', version: 1,
      data: { name: 'TEST creek', kit: 'air-water', lat: null, lon: null },
      meta: { tags: [], status: 'active', visibility: 'private' },
      createdAt: '2026-12-23T00:00:00Z', updatedAt: '2026-12-23T00:00:00Z',
    }];
    render(<FlagLine />);
    fireEvent.click(screen.getByRole('button', { name: /^Field Log$/ }));
    fireEvent.change(screen.getByLabelText('Place'), { target: { value: 'p1' } });
    fireEvent.change(screen.getByLabelText('What you saw'), { target: { value: 'TEST water clear' } });
    expect(screen.getByText(/Untied strip — draft on this device only, not saved yet/)).toBeInTheDocument();
    expect(screen.queryByText(/tape tied/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save field record' }));
    await waitFor(() => expect(state.createVisit).toHaveBeenCalled());
    expect(await screen.findByText(/Server confirmed your field record .* tape tied/)).toBeInTheDocument();
  });

  it('a failed save keeps the draft untied and says so', async () => {
    state.places = [{
      id: 'p1', title: 'TEST creek', ownerId: 'u', version: 1,
      data: { name: 'TEST creek', kit: 'air-water', lat: null, lon: null },
      meta: { tags: [], status: 'active', visibility: 'private' },
      createdAt: '2026-12-23T00:00:00Z', updatedAt: '2026-12-23T00:00:00Z',
    }];
    state.createVisit.mockRejectedValueOnce(new Error('offline'));
    render(<FlagLine />);
    fireEvent.click(screen.getByRole('button', { name: /^Field Log$/ }));
    fireEvent.change(screen.getByLabelText('Place'), { target: { value: 'p1' } });
    fireEvent.change(screen.getByLabelText('What you saw'), { target: { value: 'TEST offline note' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save field record' }));
    expect(await screen.findByText(/tape stays untied and your draft is kept/)).toBeInTheDocument();
    expect(screen.getByLabelText('What you saw')).toHaveValue('TEST offline note');
  });
});

describe('MapView fallback (blocker 1)', () => {
  it('renders the places as a list with a note instead of crashing without WebGL2', () => {
    render(<MapView markers={[{ lat: 41.65, lng: -73.91, label: 'TEST creek', popup: 'Air & water' }]} />);
    expect(screen.getByTestId('mapview-fallback')).toBeInTheDocument();
    expect(screen.getByText(/Map needs WebGL/)).toBeInTheDocument();
    expect(screen.getByText('TEST creek')).toBeInTheDocument();
    expect(screen.getByText(/41\.65000, -73\.91000/)).toBeInTheDocument();
  });
});
