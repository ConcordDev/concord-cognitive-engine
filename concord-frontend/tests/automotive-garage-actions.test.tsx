/** The Garage: saving, refusing bad input, passing on a refusal, and what a visitor sees. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const mock = vi.hoisted(() => ({ run: vi.fn(), answers: {} as Record<string, unknown> }));
vi.mock('@/lib/api/client', () => ({ lensRun: mock.run }));

import { GarageSection } from '@/components/automotive/GarageSection';
import { GUEST_BLOCKED_MESSAGE } from '@/lib/guest-bridge';
import { GuestProvider } from '@/lib/guest';

const car = { id: 'veh_1', number: '1', name: 'Daily', make: 'Honda', model: 'Civic', year: 2019, odometer: 50000, odometerUnit: 'mi', fuelUnit: 'gal', licensePlate: '' };
const calls = (action: string) => mock.run.mock.calls.map((c) => c[0]).filter((c) => c.action === action).map((c) => c.input);
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  mock.answers = {
    'vehicles-list': { vehicles: [car] },
    'fuel-list': { fuel: [{ id: 'f1', date: '2026-12-01', odometer: 50000, volume: 10, totalCost: 35, pricePerUnit: 3.5, fuelGrade: 'regular', mpg: 30, station: 'Shell' }] },
    'service-list': { service: [{ id: 's1', serviceType: 'Oil change', date: '2026-11-20', odometer: 49000, cost: 60, shop: 'Quick Lube', notes: '' }] },
    'service-reminders': { reminders: [
      { scheduleId: 'r1', serviceType: 'Brake fluid', status: 'overdue', milesStatus: { milesRemaining: -250 } },
      { scheduleId: 'r2', serviceType: 'Coolant', status: 'due_soon', dateStatus: { daysRemaining: 9 } }] },
    'expenses-list': { expenses: [{ id: 'e1', category: 'parking', amount: 12, date: '2026-12-04', note: 'Downtown' }], byCategory: { parking: 12 }, total: 12 },
    'trips-list': { trips: [{ id: 't1', number: '1', date: '2026-12-02', distance: 42, purpose: 'business', from: 'Home', to: 'Office' }], totalMiles: 42, businessMiles: 42 },
    'documents-list': { documents: [] },
    'vehicle-stats': { lifetimeMpg: 30, totalSpend: 107, fuelSpend: 35, fillCount: 1, serviceCount: 1, milesTracked: 300, costPerMile: 0.36 },
  };
  mock.run.mockReset().mockImplementation(async ({ action }: { action: string }) => {
    const a = mock.answers[action];
    return { data: a instanceof Error ? { ok: false, error: a.message } : { ok: true, result: a ?? {} } };
  });
});

async function garage(tab?: string, onDataChanged = vi.fn()) {
  render(<GarageSection onDataChanged={onDataChanged} />);
  await screen.findByRole('button', { name: 'Edit Daily' });
  if (tab) press(tab);
  return onDataChanged;
}

describe('Garage', () => {
  it('invites a visitor to make an account rather than reporting a failure', async () => {
    mock.answers['vehicles-list'] = new Error(GUEST_BLOCKED_MESSAGE);
    render(<GuestProvider value><GarageSection /></GuestProvider>);
    expect(await screen.findByRole('link', { name: 'Create a free account' })).toBeInTheDocument();
    expect(screen.queryByText(GUEST_BLOCKED_MESSAGE)).toBeNull();
  });

  it('shows a member the real failure', async () => {
    mock.answers['vehicles-list'] = new Error('garage store busy');
    render(<GarageSection />);
    expect(await screen.findByText(/garage store busy/)).toBeInTheDocument();
  });

  it('will not save a car without a name, then saves what was typed', async () => {
    const changed = await garage();
    press('Add');
    fireEvent.submit(screen.getByRole('form', { name: 'Add a vehicle' }));
    expect(calls('vehicles-create')).toEqual([]);
    type('Vehicle name', ' Van '); type('Make', 'Ford'); type('Year', '2021'); type('Current odometer', '1200');
    fireEvent.submit(screen.getByRole('form', { name: 'Add a vehicle' }));
    await waitFor(() => expect(calls('vehicles-create')).toEqual([{ name: 'Van', make: 'Ford', model: '', year: '2021', odometer: '1200' }]));
    await waitFor(() => expect(changed).toHaveBeenCalled());
  });

  it('keeps the form open with the reason when a save is refused', async () => {
    mock.answers['vehicles-update'] = new Error('Odometer cannot go backwards.');
    await garage();
    press('Edit Daily');
    type('Current odometer', '10');
    fireEvent.submit(screen.getByRole('form', { name: 'Edit vehicle' }));
    expect(await screen.findByText('Odometer cannot go backwards.')).toBeInTheDocument();
    expect(calls('vehicles-update')[0]).toMatchObject({ id: 'veh_1', odometer: '10' });
  });

  it('says how far past due a service is, and removes a schedule only when agreed', async () => {
    const ask = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    await garage();
    expect(await screen.findByText('250 mi overdue')).toBeInTheDocument();
    expect(screen.getByText('9 days left')).toBeInTheDocument();
    press('Remove Brake fluid schedule');
    expect(calls('schedule-delete')).toEqual([]);
    press('Remove Brake fluid schedule');
    await waitFor(() => expect(calls('schedule-delete')).toEqual([{ id: 'r1' }]));
    ask.mockRestore();
  });

  it('adds a recurring service from the answers given', async () => {
    const answers = ['Oil change', '5000', '', '48000'];
    const ask = vi.spyOn(window, 'prompt').mockImplementation(() => answers.shift() ?? null);
    await garage();
    press('Schedule');
    await waitFor(() => expect(calls('schedule-create')).toEqual([{ vehicleId: 'veh_1', serviceType: 'Oil change', intervalMiles: 5000, intervalMonths: undefined, lastDoneOdometer: 48000 }]));
    ask.mockRestore();
  });

  it('refuses an impossible fill-up, then changes the one that was opened', async () => {
    await garage('Fuel');
    press('Edit');
    type('Volume', '0');
    fireEvent.submit(screen.getByRole('form', { name: 'Edit fill-up' }));
    expect(screen.getByText('Enter a volume greater than 0.')).toBeInTheDocument();
    type('Volume', '11.5');
    fireEvent.submit(screen.getByRole('form', { name: 'Edit fill-up' }));
    await waitFor(() => expect(calls('fuel-update')).toEqual([{ id: 'f1', volume: 11.5, totalCost: 35, odometer: 50000, station: 'Shell' }]));
  });

  it('logs a service against the open car', async () => {
    await garage('Service');
    press('Log service');
    fireEvent.submit(screen.getByRole('form', { name: 'Log service' }));
    expect(calls('service-log')).toEqual([]);
    type('Service type', 'New tyres'); type('Cost ($)', '420'); type('Shop', 'Tire Barn');
    fireEvent.submit(screen.getByRole('form', { name: 'Log service' }));
    await waitFor(() => expect(calls('service-log')).toEqual([{ vehicleId: 'veh_1', serviceType: 'New tyres', cost: 420, odometer: 50000, shop: 'Tire Barn' }]));
  });

  it('logs and corrects an expense', async () => {
    const answers = ['toll', '6.5', 'Bridge', '14', 'Airport'];
    const ask = vi.spyOn(window, 'prompt').mockImplementation(() => answers.shift() ?? null);
    await garage('Expenses');
    press('Log expense');
    await waitFor(() => expect(calls('expenses-log')).toEqual([{ vehicleId: 'veh_1', category: 'toll', amount: 6.5, note: 'Bridge' }]));
    press('Edit');
    await waitFor(() => expect(calls('expenses-update')).toEqual([{ id: 'e1', amount: 14, note: 'Airport', category: 'parking' }]));
    ask.mockRestore();
  });

  it('corrects a trip and deletes it only after a second press', async () => {
    await garage('Trips');
    press('Edit');
    type('Distance (mi)', '44');
    fireEvent.submit(screen.getByRole('form', { name: 'Edit trip' }));
    await waitFor(() => expect(calls('trips-update')).toEqual([{ id: 't1', distance: 44, from: 'Home', to: 'Office', purpose: 'business' }]));
    press('Delete trip');
    expect(calls('trips-delete')).toEqual([]);
    press(/^Confirm delete trip/);
    await waitFor(() => expect(calls('trips-delete')).toEqual([{ id: 't1' }]));
  });
});
