/// <reference types="@testing-library/jest-dom/vitest" />
/**
 * /lenses/automotive — Glovebox paperwork renewals (contract updated
 * 2026-12-24 for the Cleaner's-Rail-style redesign: the page is now a
 * thin shell over Glovebox, which reads automotive.glove-board; the
 * renewals surface is the Garage right-rail "Paperwork renewals" card
 * + Paperwork room, derived from documents/renewals records with
 * days-left from stated expiry. Intent preserved from the Wave 4
 * renewals-upcoming widget pin: real renewals render with status +
 * days, and nothing is fabricated when the sleeve is empty.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

const lensRun = vi.fn();
vi.mock('@/lib/api/client', () => ({ lensRun: (spec: any) => lensRun(spec.domain, spec.action, spec.input) }));

import AutomotiveLensPage from '@/app/lenses/automotive/page';

const VEHICLE = {
  id: 'veh1', number: 'V-001', name: 'Daily driver', make: 'Testmake', model: 'Hatch',
  year: 2019, color: '', licensePlate: '', vinMasked: '',
  odometerDerived: 42000, odometerRecorded: 42000, odometerUnit: 'mi', fuelUnit: 'gal',
  fuelTotals: { entries: 0, volume: 0, cost: 0, lastDate: null },
  chargeTotals: { sessions: 0, kwh: 0, cost: 0, lastDate: null },
  economy: null, fuelEconomy: null, chargeEconomy: null, serviceCount: 0,
  lastService: null, sticker: null, nextService: null,
  paperworkNearest: { id: 'ren_1', title: 'Progressive policy', expiryDate: '2027-01-14', daysLeft: 21, status: 'due_soon' },
  expensesYear: 0,
};
function boardWith(paperwork: unknown[]) {
  return {
    today: '2026-12-24', settings: { currency: 'USD' },
    aggregate: { vehicles: 1, fuelEntries: 0, chargeSessions: 0, serviceEntries: 0, overdue: 0, dueSoon: 0, paperworkExpired: 1, paperworkDueSoon: 1, appointmentsUpcoming: 0, shops: 0, outOfOrderReadings: 0 },
    vehicles: [paperwork.length ? VEHICLE : { ...VEHICLE, paperworkNearest: null }], fuel: [], service: [], schedule: [], paperwork,
    money: { year: '2026', byCategoryYear: {}, totalYear: 0, totalAll: 0, expenses: [] },
    trips: { list: [], totalMiles: 0, businessMiles: 0 },
    shops: [], appointments: [], obd: { count: 0, latestByVehicle: {} }, attachments: [],
  };
}
const PAPERWORK = [
  { id: 'ren_2', source: 'renewal', kind: 'registration', title: 'DMV registration', provider: '', policyMasked: '', vehicleId: 'veh1', vehicleName: 'Daily driver', expiryDate: '2026-11-14', daysLeft: -40, status: 'expired', fileUrl: '', note: '' },
  { id: 'ren_1', source: 'renewal', kind: 'insurance', title: 'Progressive policy', provider: 'Progressive', policyMasked: '', vehicleId: 'veh1', vehicleName: 'Daily driver', expiryDate: '2027-01-14', daysLeft: 21, status: 'due_soon', fileUrl: '', note: '', premium: 620 },
];

beforeEach(() => { lensRun.mockReset(); });

describe('automotive lens — glovebox paperwork renewals', () => {
  it('calls automotive.glove-board on mount', async () => {
    lensRun.mockImplementation(async (_d: string, name: string) =>
      name === 'glove-board' ? { data: { ok: true, result: boardWith([]) } } : { data: { ok: true, result: {} } });
    render(<AutomotiveLensPage />);
    await waitFor(() => expect(lensRun).toHaveBeenCalledWith('automotive', 'glove-board', expect.anything()));
  });

  it('renders real renewals with status + days words from stated expiry', async () => {
    lensRun.mockImplementation(async (_d: string, name: string) =>
      name === 'glove-board' ? { data: { ok: true, result: boardWith(PAPERWORK) } } : { data: { ok: true, result: {} } });
    render(<AutomotiveLensPage />);
    await screen.findByText('Paperwork renewals');
    expect(screen.getAllByText(/Progressive policy/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/DMV registration/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/in 21 days/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/expired 40 days ago/).length).toBeGreaterThan(0);
  });

  it('empty sleeve is honest, no fabricated renewals', async () => {
    lensRun.mockImplementation(async (_d: string, name: string) =>
      name === 'glove-board' ? { data: { ok: true, result: boardWith([]) } } : { data: { ok: true, result: {} } });
    render(<AutomotiveLensPage />);
    await screen.findByText(/No paperwork on record/);
    expect(screen.queryByText(/Progressive policy/)).toBeNull();
  });
});
