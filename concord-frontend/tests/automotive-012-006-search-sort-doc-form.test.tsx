// FIX-automotive-012: no search/filter/sort existed on any child-record
// list (Fuel, Service, Expenses, Trips, Docs) — the Garage vehicle list's
// Search + Sort were the only controls in the lens. Each child tab now
// renders a search input + a sort select; typing filters that tab's rows
// and the sort reorders them by date.
//
// FIX-automotive-006: the document editor was a window.prompt() chain —
// Add made a blank document and Edit did nothing under a walk, and the
// expiry field never existed in the DOM. Add / Edit now open a real
// inline form with an Expiry date field; saving calls documents-create
// / documents-update with the expiry.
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
  routes.set('automotive:fuel-list', () => ({
    fuel: [
      { id: 'fuel_1', date: '2026-12-01', odometer: 50000, volume: 10, totalCost: 35, pricePerUnit: 3.5, fuelGrade: 'regular', mpg: 30, station: 'Shell' },
      { id: 'fuel_2', date: '2026-12-05', odometer: 50300, volume: 11, totalCost: 38, pricePerUnit: 3.45, fuelGrade: 'premium', mpg: 31, station: 'Chevron' },
    ],
  }));
  routes.set('automotive:service-list', () => ({
    service: [
      { id: 'svc_1', serviceType: 'Oil change', date: '2026-11-20', odometer: 49000, cost: 60, shop: 'Quick Lube', notes: '' },
      { id: 'svc_2', serviceType: 'Tire rotation', date: '2026-12-03', odometer: 50200, cost: 55, shop: 'Tire Barn', notes: '' },
    ],
  }));
  routes.set('automotive:service-reminders', () => ({ reminders: [] }));
  routes.set('automotive:expenses-list', () => ({
    expenses: [
      { id: 'exp_1', category: 'fuel', amount: 35, date: '2026-12-01', note: 'Shell fill' },
      { id: 'exp_2', category: 'parking', amount: 12, date: '2026-12-04', note: 'Downtown garage' },
    ],
    byCategory: { fuel: 35, parking: 12 }, total: 47,
  }));
  routes.set('automotive:trips-list', () => ({
    trips: [
      { id: 'trip_1', number: '1', date: '2026-12-02', distance: 42, purpose: 'business', from: 'Home', to: 'Office' },
      { id: 'trip_2', number: '2', date: '2026-12-06', distance: 120, purpose: 'personal', from: 'Home', to: 'Lake House' },
    ],
    totalMiles: 162, businessMiles: 42,
  }));
  routes.set('automotive:documents-list', () => ({
    documents: [
      { id: 'doc_1', kind: 'insurance', title: 'Auto Policy', provider: 'Acme Insurance', expiryDate: '2027-06-01', expired: false, expiringSoon: false },
      { id: 'doc_2', kind: 'registration', title: 'Registration Card', provider: 'DMV', expiryDate: '2026-09-30', expired: true, expiringSoon: false },
    ],
  }));
  routes.set('automotive:vehicle-stats', () => ({
    lifetimeMpg: 30, totalSpend: 115, fuelSpend: 73, fillCount: 2, serviceCount: 2, milesTracked: 300, costPerMile: 0.38,
  }));
  routes.set('automotive:documents-create', () => ({ document: { id: 'doc_new' } }));
  routes.set('automotive:documents-update', () => ({ document: { id: 'doc_1' } }));
}

beforeEach(() => { routes.clear(); lensRunMock.mockClear(); seed(); });

async function openTab(label: string) {
  render(<GarageSection />);
  await screen.findAllByText('car2');
  fireEvent.click(screen.getByRole('button', { name: label }));
}

describe('FIX-automotive-012 child-record search and sort', () => {
  // The match/noMatch terms are fields each row renders in its own
  // element (a fuel row does not render its station, a service row
  // renders shop inside a combined line, a trip row renders from/to
  // joined — so those are not exact-text targets).
  it.each([
    ['Fuel', 'Search fuel', 'Sort fuel', '2026-12-05', '2026-12-01'],
    ['Service', 'Search service', 'Sort service', 'Tire rotation', 'Oil change'],
    ['Expenses', 'Search expenses', 'Sort expenses', 'Downtown garage', 'Shell fill'],
    ['Trips', 'Search trips', 'Sort trips', 'personal', 'business'],
    ['Docs', 'Search documents', 'Sort documents', 'Registration Card', 'Auto Policy'],
  ])('%s tab renders search + sort, and searching filters to the matching row', async (tab, searchLabel, sortLabel, match, noMatch) => {
    await openTab(tab);
    const search = screen.getByLabelText(searchLabel);
    expect(search).toBeInTheDocument();
    expect(screen.getByLabelText(sortLabel)).toBeInTheDocument();
    // The child lists load in a separate effect after the vehicle loads —
    // wait for the matching row to render before filtering, or the
    // assertion races the load.
    await screen.findByText(match);
    fireEvent.change(search, { target: { value: match } });
    expect(screen.getByText(match)).toBeInTheDocument();
    expect(screen.queryByText(noMatch)).not.toBeInTheDocument();
  });

  it('Fuel sort reorders by date: newest first shows the later date first', async () => {
    await openTab('Fuel');
    const sort = screen.getByLabelText('Sort fuel') as HTMLSelectElement;
    expect(sort.value).toBe('newest');
    const rows = screen.getAllByText(/2026-12-0/);
    expect(rows[0].textContent).toBe('2026-12-05');
    fireEvent.change(sort, { target: { value: 'oldest' } });
    const reordered = screen.getAllByText(/2026-12-0/);
    expect(reordered[0].textContent).toBe('2026-12-01');
  });
});

describe('FIX-automotive-006 document editor form', () => {
  it('Add document opens a real form with an Expiry date field in the DOM, and saving calls documents-create with the expiry', async () => {
    await openTab('Docs');
    fireEvent.click(screen.getByRole('button', { name: 'Add document' }));
    expect(screen.getByRole('form', { name: 'Add document' })).toBeInTheDocument();
    // The verdict's page-wide search found no 'Expiry' text in the DOM —
    // the field must exist as a real DOM element.
    const expiry = screen.getByLabelText('Expiry date');
    expect(expiry).toBeInTheDocument();
    expect(expiry.tagName).toBe('INPUT');
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'New Policy' } });
    fireEvent.change(screen.getByLabelText('Provider'), { target: { value: 'Acme' } });
    fireEvent.change(expiry, { target: { value: '2027-01-15' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save document' }));
    await vi.waitFor(() => {
      expect(callsFor('documents-create')).toHaveLength(1);
    });
    expect(callsFor('documents-create')[0][0]).toMatchObject({
      input: expect.objectContaining({ title: 'New Policy', provider: 'Acme', expiryDate: '2027-01-15', kind: 'other' }),
    });
  });

  it('Edit opens the form pre-filled with the document title and expiry, and saving calls documents-update', async () => {
    await openTab('Docs');
    const editButtons = screen.getAllByRole('button', { name: 'Edit' });
    fireEvent.click(editButtons[0]);
    expect(screen.getByRole('form', { name: 'Edit document' })).toBeInTheDocument();
    expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Auto Policy');
    expect((screen.getByLabelText('Expiry date') as HTMLInputElement).value).toBe('2027-06-01');
    fireEvent.change(screen.getByLabelText('Expiry date'), { target: { value: '2027-07-01' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await vi.waitFor(() => {
      expect(callsFor('documents-update')).toHaveLength(1);
    });
    expect(callsFor('documents-update')[0][0]).toMatchObject({
      input: expect.objectContaining({ id: 'doc_1', title: 'Auto Policy', expiryDate: '2027-07-01' }),
    });
  });

  it('Add document with an empty title surfaces a validation error and does not call documents-create', async () => {
    await openTab('Docs');
    fireEvent.click(screen.getByRole('button', { name: 'Add document' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save document' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Title is required.');
    expect(callsFor('documents-create')).toHaveLength(0);
  });
});
