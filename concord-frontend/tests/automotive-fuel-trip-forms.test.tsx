// FIX-automotive-007: "Log fill-up" and "Log trip" open real inline forms
// (they used window.prompt chains, which walker/automation contexts suppress).
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';

type Handler = (input: Record<string, unknown>) => unknown;
const routes = new Map<string, Handler>();
const lensRunMock = vi.fn((...args: unknown[]) => {
  const first = args[0] as Record<string, unknown> | string;
  let domain = ''; let action = ''; let input: Record<string, unknown> = {};
  if (typeof first === 'object' && first !== null) {
    domain = String(first.domain); action = String(first.action);
    input = (first.input as Record<string, unknown>) || {};
  } else {
    domain = String(first); action = String(args[1]);
    input = (args[2] as Record<string, unknown>) || {};
  }
  const handler = routes.get(`${domain}:${action}`);
  const result = handler ? handler(input) : {};
  return Promise.resolve({ data: { ok: true, result } });
});

vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRunMock(...a) }));

import { GarageSection } from '@/components/automotive/GarageSection';

function callsFor(action: string) {
  return lensRunMock.mock.calls.filter((args) => {
    const first = args[0] as Record<string, unknown> | string;
    return typeof first === 'object' && first !== null ? first.action === action : args[1] === action;
  });
}

function seed() {
  routes.set('automotive:vehicles-list', () => ({
    vehicles: [{ id: 'veh_1', number: '1', name: 'car2', make: 'Honda', model: 'Civic', year: 2019, odometer: 50000, odometerUnit: 'mi', fuelUnit: 'gal', licensePlate: 'ABC123' }],
  }));
  routes.set('automotive:fuel-list', () => ({ fuel: [] }));
  routes.set('automotive:service-list', () => ({ service: [] }));
  routes.set('automotive:service-reminders', () => ({ reminders: [] }));
  routes.set('automotive:expenses-list', () => ({ expenses: [], byCategory: {}, total: 0 }));
  routes.set('automotive:trips-list', () => ({ trips: [], totalMiles: 0, businessMiles: 0 }));
  routes.set('automotive:documents-list', () => ({ documents: [] }));
  routes.set('automotive:vehicle-stats', () => ({
    lifetimeMpg: null, totalSpend: 0, fuelSpend: 0, fillCount: 0, serviceCount: 0, milesTracked: 0, costPerMile: null,
  }));
  routes.set('automotive:fuel-log', () => ({ entry: { id: 'fuel_1' } }));
  routes.set('automotive:trips-log', () => ({ trip: { id: 'trip_1' } }));
}

beforeEach(() => { routes.clear(); lensRunMock.mockClear(); seed(); });

describe('FIX-automotive-007 fuel and trip forms', () => {
  it('Log fill-up opens a real form and saving calls fuel-log', async () => {
    render(<GarageSection />);
    await screen.findAllByText('car2');
    fireEvent.click(screen.getByRole('button', { name: 'Fuel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Log fill-up' }));
    expect(screen.getByRole('form', { name: 'Log fill-up' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Volume'), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('Total cost ($)'), { target: { value: '35' } });
    fireEvent.change(screen.getByLabelText('Odometer'), { target: { value: '50100' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save fill-up' }));
    await screen.findByText('No fill-ups logged.');
    expect(callsFor('fuel-log')).toHaveLength(1);
    expect(callsFor('fuel-log')[0][0]).toMatchObject({ input: expect.objectContaining({ volume: 10, totalCost: 35, odometer: 50100 }) });
  });

  it('Log trip opens a real form and saving calls trips-log', async () => {
    render(<GarageSection />);
    await screen.findAllByText('car2');
    fireEvent.click(screen.getByRole('button', { name: 'Trips' }));
    fireEvent.click(screen.getByRole('button', { name: 'Log trip' }));
    expect(screen.getByRole('form', { name: 'Log trip' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Distance (mi)'), { target: { value: '42' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save trip' }));
    await screen.findByText('No trips logged.');
    expect(callsFor('trips-log')).toHaveLength(1);
    expect(callsFor('trips-log')[0][0]).toMatchObject({ input: expect.objectContaining({ distance: 42 }) });
  });
});
