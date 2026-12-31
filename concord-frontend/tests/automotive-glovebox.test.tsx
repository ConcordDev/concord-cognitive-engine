/// <reference types="@testing-library/jest-dom/vitest" />
// Automotive — The Glovebox (approved look 2026-12-22 17:43 ET).
// Own record not live link; sticker only from recorded service;
// economy full-tank/charge-session basis; paperwork days-left;
// money categories reconcile; DTC not a diagnosis; VIN decode does
// not claim title/finance history.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (spec: any) => lensRun(spec.domain, spec.action, spec.input) }));

import Glovebox, { gloveWords } from '@/components/automotive/Glovebox';

const VEHICLE = {
  id: 'veh1', number: 'V-001', name: 'Hatch', make: 'Testmake', model: 'Hatchback',
  year: 2019, color: '', licensePlate: 'TEST-123', vinMasked: '…4352',
  odometerDerived: 42400, odometerRecorded: 42000, odometerUnit: 'mi', fuelUnit: 'gal',
  fuelTotals: { entries: 3, volume: 22, cost: 79, lastDate: '2026-12-15' },
  chargeTotals: { sessions: 0, kwh: 0, cost: 0, lastDate: null },
  economy: { value: 30, unit: 'mi/gal', basis: 'Full-tank pairs only: 300 mi over 10 gal across 1 pair. Partial fills excluded.', partialFillsExcluded: 1 },
  fuelEconomy: null, chargeEconomy: null, serviceCount: 1,
  lastService: { serviceType: 'Oil Change', date: '2026-11-01', odometer: 41500 },
  sticker: { serviceType: 'Oil Change', date: '2026-11-01', odometer: 41500, shop: 'Corner Garage', nextDueOdometer: 46500, nextDueDate: null, basis: 'Printed from the recorded service + its schedule interval.' },
  nextService: { id: 'sch1', serviceType: 'Brake Inspection', status: 'overdue', milesRemaining: null, dueDate: '2026-12-01', daysRemaining: -23 },
  paperworkNearest: { id: 'doc2', title: 'Registration', expiryDate: '2026-12-01', daysLeft: -23, status: 'expired' },
  expensesYear: 272.5,
};
const BOARD = {
  today: '2026-12-24',
  settings: { currency: 'USD' },
  aggregate: { vehicles: 1, fuelEntries: 3, chargeSessions: 0, serviceEntries: 1, overdue: 1, dueSoon: 0, paperworkExpired: 1, paperworkDueSoon: 1, appointmentsUpcoming: 0, shops: 0, outOfOrderReadings: 0 },
  vehicles: [VEHICLE],
  fuel: [
    { id: 'f2', vehicleId: 'veh1', vehicleName: 'Hatch', kind: 'fill', date: '2026-12-10', odometer: 42300, volume: 10, totalCost: 36, fullTank: true, station: '', outOfOrder: false },
    { id: 'f1', vehicleId: 'veh1', vehicleName: 'Hatch', kind: 'fill', date: '2026-12-01', odometer: 42000, volume: 10, totalCost: 35, fullTank: true, station: '', outOfOrder: false },
  ],
  service: [{ id: 's1', vehicleId: 'veh1', vehicleName: 'Hatch', serviceType: 'Oil Change', date: '2026-11-01', odometer: 41500, cost: 60, shop: 'Corner Garage', outOfOrder: false }],
  schedule: [{ id: 'sch1', vehicleId: 'veh1', vehicleName: 'Hatch', serviceType: 'Brake Inspection', intervalMiles: null, intervalMonths: 12, lastDoneOdometer: null, lastDoneDate: '2025-12-01', dueAtOdometer: null, milesRemaining: null, dueDate: '2026-12-01', daysRemaining: -23, status: 'overdue', basis: 'Derived from last done 2025-12-01 + interval, against derived odometer 42400 and 2026-12-24.' }],
  paperwork: [
    { id: 'doc2', source: 'document', kind: 'registration', title: 'Registration', provider: '', policyMasked: '', vehicleId: 'veh1', vehicleName: 'Hatch', expiryDate: '2026-12-01', daysLeft: -23, status: 'expired', fileUrl: '', note: '' },
    { id: 'doc1', source: 'document', kind: 'insurance', title: 'Insurance card', provider: 'Test Mutual', policyMasked: '…OL-9', vehicleId: 'veh1', vehicleName: 'Hatch', expiryDate: '2027-01-10', daysLeft: 17, status: 'due_soon', fileUrl: '', note: '' },
  ],
  money: {
    year: '2026', byCategoryYear: { fuel: 92.5, maintenance: 60, insurance: 120 },
    totalYear: 272.5, totalAll: 272.5,
    expenses: [{ id: 'e1', vehicleId: 'veh1', vehicleName: 'Hatch', category: 'insurance', amount: 120, date: '2026-12-05', note: 'December premium', source: 'manual' }],
  },
  trips: { list: [], totalMiles: 65, businessMiles: 40 },
  shops: [], appointments: [], obd: { count: 0, latestByVehicle: {} }, attachments: [],
  note: 'Your own record — not a live link to the car.',
};

beforeEach(() => {
  lensRun.mockReset();
  lensRun.mockImplementation(async (_domain: string, action: string) => {
    if (action === 'glove-board') return { data: { ok: true, result: BOARD } };
    if (action === 'diagnosticLookup') return { data: { ok: true, result: {
      code: 'P0300', system: 'Powertrain', severity: 'moderate',
      description: 'Random/multiple cylinder misfire detected',
      commonCauses: ['Worn spark plugs', 'Vacuum leak'],
      repairGuidance: 'Inspect plugs and coils.', estimatedCost: { low: 150, high: 450 },
      urgency: 'Schedule repair within 1 week', source: 'sae-j2012',
    } } };
    return { data: { ok: true, result: { note: 'Recorded.' } } };
  });
});

describe('automotive glovebox', () => {
  it('rooms once, aggregate, sticker from recorded service, VIN masked', async () => {
    render(<Glovebox />);
    await screen.findByRole('button', { name: 'Open Hatch' });
    for (const room of ['Garage', 'Fuel & Charge', 'Service', 'Paperwork', 'Money', 'Light on', 'VIN check']) {
      expect(screen.getAllByRole('button', { name: room })).toHaveLength(1);
    }
    expect(screen.getByText(/Showing 1 of 1/)).toBeTruthy();
    expect(screen.getByText(/A new sticker prints only when a service is recorded/)).toBeTruthy();
    expect(screen.getByText(/46,500 mi/)).toBeTruthy();
    expect(document.body.textContent).toContain('…4352');
    expect(document.body.textContent).not.toContain('1HGCM82633A004352');
    expect(document.body.textContent).not.toMatch(/Maple Street|Alex M|78%|212 mi est/);
  });

  it('deleting a vehicle asks in the glovebox, never the browser box; Keep leaves it', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm');
    render(<Glovebox />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open Hatch' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete vehicle' }));
    expect(screen.getByRole('alertdialog', { name: /Delete Hatch and all its fuel, service, paperwork and money records\? This cannot be undone\./ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Delete vehicle' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete vehicle' }));
    await vi.waitFor(() => expect(lensRun.mock.calls.filter((c) => c[1] === 'vehicles-delete')).toHaveLength(1));
    expect(confirmSpy).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
  });

  it('fuel economy basis full-tank only, partial excluded named', async () => {
    render(<Glovebox />);
    fireEvent.click(await screen.findByRole('button', { name: 'Fuel & Charge' }));
    expect(await screen.findByRole('button', { name: 'Log fill-up' })).toBeTruthy();
    expect(screen.getByText(/Full-tank pairs only: 300 mi over 10 gal/)).toBeTruthy();
    expect(screen.getAllByText(/30 mi\/gal/).length).toBeGreaterThan(0);
  });

  it('paperwork expired first with days words; money categories reconcile', async () => {
    render(<Glovebox />);
    fireEvent.click(await screen.findByRole('button', { name: 'Paperwork' }));
    await screen.findByText(/expired 23 days ago/);
    expect(screen.getByText(/in 17 days/)).toBeTruthy();
    expect(screen.getByText(/Concord does not verify cover/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Money' }));
    await screen.findByText(/Total recorded 2026/);
    expect(screen.getAllByText(/USD 272\.50/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Categories sum to the total/)).toBeTruthy();
  });

  it('light on: DTC reference, not a diagnosis, cost range not a quote', async () => {
    render(<Glovebox />);
    fireEvent.click(await screen.findByRole('button', { name: 'Light on' }));
    fireEvent.change(await screen.findByLabelText('Diagnostic trouble code'), { target: { value: 'P0300' } });
    fireEvent.click(screen.getByRole('button', { name: 'Look up code' }));
    await screen.findByText(/Random\/multiple cylinder misfire/);
    expect(screen.getAllByText(/not a diagnosis/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/not a quote/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/built-in SAE J2012 reference/).length).toBeGreaterThan(0);
  });

  it('vin check disclaims title/finance/write-off history', async () => {
    render(<Glovebox />);
    fireEvent.click(await screen.findByRole('button', { name: 'VIN check' }));
    await screen.findByText(/check title,/);
    expect(document.body.textContent).toMatch(/finance, write-off/);
    expect(document.body.textContent).not.toMatch(/No outstanding finance/);
  });
});

describe('automotive figma-refine frontend guards', () => {
  it('humaniser never surfaces raw STATE codes', () => {
    expect(gloveWords('glove-board', 'STATE unavailable')).not.toMatch(/STATE unavailable/);
  });
});
