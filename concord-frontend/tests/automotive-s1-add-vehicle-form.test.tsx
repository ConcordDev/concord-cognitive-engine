// Automotive S1 pin — the vehicle-create controls must open a real
// inline form, not a window.prompt chain.
//
// Failure shape (R2 batch check, 2026-12-03): all four create controls
// dead — click applied, nothing happened. Handler-layer trace (B11,
// 2026-12-04): the vehicles-create verb is registered and the handlers
// are bound; the click dies at window.prompt, a native dialog that
// automation/walker contexts suppress (returns null), so the handler
// returns silently. The cure replaces the prompt chain with an inline
// form for create + edit (and the service log/edit pair the S1
// lifecycle needs next).
//
// On the pre-fix tree these tests fail: no form ever renders, and
// window.prompt is the only path.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

type Handler = (input: Record<string, unknown>) => unknown;
const routes = new Map<string, Handler>();
const lensRunMock = vi.fn((...args: unknown[]) => {
  const first = args[0] as Record<string, unknown>;
  const handler = routes.get(`${first.domain}:${first.action}`);
  const result = handler ? handler((first.input as Record<string, unknown>) || {}) : {};
  return Promise.resolve({ data: { ok: true, result } });
});
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRunMock(...a) }));

import { GarageSection } from '@/components/automotive/GarageSection';

function callsFor(action: string) {
  return lensRunMock.mock.calls.filter((args) => (args[0] as Record<string, unknown>).action === action);
}

beforeEach(() => {
  routes.clear();
  lensRunMock.mockClear();
  routes.set('automotive:vehicles-list', () => ({ vehicles: [] }));
  // Native dialogs are suppressed in walker contexts; prove the cure
  // never depends on them.
  vi.stubGlobal('prompt', vi.fn(() => null));
  vi.stubGlobal('alert', vi.fn());
});

describe('Automotive S1 — add-vehicle inline form', () => {
  it('"Add your first vehicle" opens the form; submit fires vehicles-create with the filled fields', async () => {
    routes.set('automotive:vehicles-create', () => ({
      vehicle: { id: 'veh_new', number: '1', name: 'PR2AUTO-PROBE-1101', make: 'PR2', model: 'Probe', year: 2026, odometer: 0, odometerUnit: 'mi', fuelUnit: 'gal', licensePlate: '' },
    }));
    render(<GarageSection />);
    fireEvent.click(await screen.findByText('Add your first vehicle'));
    const form = await screen.findByRole('form', { name: 'Add a vehicle' });
    expect(form).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Vehicle name'), { target: { value: 'PR2AUTO-PROBE-1101' } });
    fireEvent.change(screen.getByLabelText('Make'), { target: { value: 'PR2' } });
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'Probe' } });
    fireEvent.change(screen.getByLabelText('Year'), { target: { value: '2026' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add vehicle' }));
    await waitFor(() => expect(callsFor('vehicles-create')).toHaveLength(1));
    const input = (callsFor('vehicles-create')[0][0] as Record<string, unknown>).input as Record<string, unknown>;
    expect(input.name).toBe('PR2AUTO-PROBE-1101');
    expect(input.make).toBe('PR2');
    expect(input.model).toBe('Probe');
    expect(window.prompt).not.toHaveBeenCalled();
  });

  it('the Garage "Add" button opens the same form; empty name refuses inline', async () => {
    render(<GarageSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add' }));
    await screen.findByRole('form', { name: 'Add a vehicle' });
    fireEvent.click(screen.getByRole('button', { name: 'Add vehicle' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(callsFor('vehicles-create')).toHaveLength(0);
  });

  it('openAddSignal (page CTA) opens the create form', async () => {
    const { rerender } = render(<GarageSection openAddSignal={0} />);
    await screen.findByText('Add your first vehicle');
    expect(screen.queryByRole('form', { name: 'Add a vehicle' })).toBeNull();
    rerender(<GarageSection openAddSignal={1} />);
    expect(await screen.findByRole('form', { name: 'Add a vehicle' })).toBeTruthy();
  });
});
