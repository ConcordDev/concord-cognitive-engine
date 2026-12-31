/** What the billing, materials and robot-fleet panels send when each control is used, and how a refusal reads. */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const lensRun = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', async (orig) => ({ ...(await orig<Record<string, unknown>>()), lensRun }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: vi.fn() }));
const data = vi.hoisted(() => ({ items: [] as unknown[], create: vi.fn(), update: vi.fn(), remove: vi.fn() }));
vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({ ...data, isLoading: false, isError: false, error: null, refetch: vi.fn() }),
}));

import { CommercialBillingPanel } from '@/components/billing/CommercialBillingPanel';
import { MaterialsLibraryPanel, type MaterialsCatalogMode } from '@/components/materials/MaterialsLibraryPanel';
import { FleetManager } from '@/components/robotics/FleetManager';

const ok = (result: unknown = {}) => ({ data: { ok: true, result } });
const no = (error: string) => ({ data: { ok: false, error } });
/** Each action's canned answer; anything else succeeds with nothing. */
const answer = (table: Record<string, unknown>) => lensRun.mockImplementation(async (_d: string, action: string) => table[action] ?? ok());
const sent = (action: string) => lensRun.mock.calls.filter((c) => c[1] === action).map((c) => c[2]);

beforeEach(() => {
  lensRun.mockReset();
  data.items = [];
  data.create.mockReset().mockResolvedValue({});
  data.update.mockReset().mockResolvedValue({});
  data.remove.mockReset();
});

describe('CommercialBillingPanel', () => {
  const org = { id: 'o1', name: 'Acme', kind: 'business', billingMode: 'concord_direct', role: 'owner' };
  const overview = {
    quotes: [{ id: 'q1', status: 'draft', totalCents: 50000 }],
    invoices: [{ id: 'i1', status: 'open', totalCents: 25000, amountPaidCents: 0, milestone: 1 }],
    serviceAgreements: [{ id: 'a1', status: 'active' }],
    moneyLive: false,
  };

  it('sends the quote, invoice and reconcile actions for the record that was clicked', async () => {
    answer({ 'commercial-org-list': ok({ orgs: [org] }), 'commercial-overview': ok(overview) });
    render(<CommercialBillingPanel />);
    await screen.findByText('Money is OFF', { exact: false });
    const press = async (name: string, action: string) => {
      const before = sent(action).length;
      const button = screen.getByRole('button', { name });
      await waitFor(() => expect(button).toBeEnabled());
      fireEvent.click(button);
      await waitFor(() => expect(sent(action).length).toBe(before + 1));
      return sent(action).at(-1);
    };
    expect(await press('Accept', 'commercial-quote-accept')).toEqual({ quoteId: 'q1' });
    expect(await press('Invoice milestone 1', 'commercial-invoice-from-quote')).toEqual({ quoteId: 'q1', milestone: 1 });
    expect(await press('Invoice milestone 2', 'commercial-invoice-from-quote')).toEqual({ quoteId: 'q1', milestone: 2 });
    expect(await press('Reconcile', 'commercial-invoice-reconcile')).toEqual({ invoiceId: 'i1' });

    fireEvent.click(screen.getByLabelText(/^Install/));
    fireEvent.click(screen.getByLabelText(/Personalized node/));
    fireEvent.change(screen.getByLabelText(/Maintenance months/), { target: { value: '99' } });
    expect(await press('Create quote', 'commercial-box-quote')).toEqual({ orgId: 'o1', includeInstall: false, includeNode: true, maintenanceMonths: 36 });
    expect(await screen.findByText('Box quote created.')).toBeInTheDocument();
  });

  it('creates the first organization, and shows a refusal in full', async () => {
    answer({ 'commercial-org-list': ok({ orgs: [] }), 'commercial-org-create': no('That name is taken') });
    render(<CommercialBillingPanel />);
    fireEvent.change(await screen.findByLabelText('Business name'), { target: { value: 'Acme' } });
    fireEvent.change(screen.getByLabelText('Billing mode'), { target: { value: 'marketplace_connect' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create organization' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That name is taken');
    expect(sent('commercial-org-create')).toEqual([{ name: 'Acme', kind: 'business', billingMode: 'marketplace_connect' }]);
  });
});

describe('MaterialsLibraryPanel', () => {
  const show = (mode: MaterialsCatalogMode) => render(<MaterialsLibraryPanel mode={mode} onModeChange={vi.fn()} />);
  /** The field under a label; the labels here sit beside their inputs. */
  const field = (label: string) => within(screen.getByRole('dialog')).getByText(label).parentElement!.querySelector('input, select, textarea') as HTMLInputElement;
  const fill = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
  const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }));

  it.each([
    ['library', 'Material', { 'Grade / Alloy': '304', 'Density (g/cm3)': '7.9', 'Tensile (MPa)': '515', Hardness: '70', 'Thermal K (W/mK)': '16.2', 'Melting (C)': '1400', 'Young\'s (GPa)': '193', Composition: 'Fe', Applications: 'Sinks' },
      { grade: '304', density: 7.9, tensileStrength: 515, hardness: 70, thermalConductivity: 16.2, meltingPoint: 1400, youngsModulus: 193, composition: 'Fe', applications: 'Sinks' }],
    ['tests', 'Test', { 'Test Type': 'Fatigue', Date: '2026-12-01', Specimen: 'S-1' }, { testType: 'Fatigue', testDate: '2026-12-01', specimen: 'S-1' }],
    ['comparisons', 'Comparison', { 'Materials to Compare': '304, 316', Criteria: 'Cost', Winner: '304' }, { comparisonMaterials: '304, 316', criteria: 'Cost', winner: '304' }],
    ['suppliers', 'Supplier', { 'Supplier Name': 'Mill', 'Lead Time': '2 weeks', MOQ: '10', 'Price/Unit': '4.5' }, { supplierName: 'Mill', leadTime: '2 weeks', moq: 10, pricePerUnit: 4.5 }],
    ['composites', 'Composite', { Components: 'Carbon', Ratio: '60/40', 'Process Method': 'RTM' }, { components: 'Carbon', ratio: '60/40', processMethod: 'RTM' }],
    ['standards', 'Standard', { Body: 'ISO', 'Standard ID': '6892' }, { standardBody: 'ISO', standardId: '6892' }],
  ] as const)('saves what was typed in %s', async (mode, type, typed, stored) => {
    show(mode);
    fireEvent.click(screen.getByRole('button', { name: 'Create First' }));
    fill('Name', 'Sample');
    fill('Status', 'approved');
    for (const [label, value] of Object.entries(typed)) fill(label, value);
    save();
    await waitFor(() => expect(data.create).toHaveBeenCalledTimes(1));
    const sentItem = data.create.mock.calls[0][0];
    expect(sentItem).toMatchObject({ title: 'Sample', meta: { status: 'approved', visibility: 'private' } });
    expect(sentItem.data).toMatchObject({ type, ...stored });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('opens a saved material with its values, and keeps the editor open when the save is refused', async () => {
    data.items = [{ id: 'm1', title: 'Steel', data: { name: 'Steel', status: 'tested', category: 'Metal', density: 7.8, meltingPoint: 1450 } }];
    data.update.mockRejectedValue({ response: { data: { error: 'Density is out of range' } } });
    show('library');
    fireEvent.click(screen.getByText('Steel'));
    expect(field('Density (g/cm3)').value).toBe('7.8');
    save();
    expect(await screen.findByText('Density is out of range')).toBeInTheDocument();
    expect(data.update.mock.calls[0][0]).toBe('m1');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('counts the catalogue on the overview and says when a search finds nothing', () => {
    data.items = [{ id: 'm1', title: 'Steel', data: { name: 'Steel', status: 'tested', category: 'Metal', density: 7.8 } }];
    const { unmount } = show('overview');
    expect(screen.getByText('Catalog Size').nextSibling).toHaveTextContent('1');
    expect(screen.getByText('Properties').nextSibling).toHaveTextContent('1');
    unmount();
    show('library');
    fireEvent.change(screen.getByPlaceholderText('Search...'), { target: { value: 'oak' } });
    fireEvent.click(screen.getByRole('button', { name: 'Clear search & filter' }));
    expect(screen.getByText('Steel')).toBeInTheDocument();
  });
});

describe('FleetManager', () => {
  const robot = { id: 'r1', name: 'Arm One', type: 'arm', status: 'idle', firmware: '1.0', battery: 80, batteryCapacityWh: 50, powerDrawW: 35, errorCount: 2, lastCommand: '' };
  const fleet = ok({ robots: [robot], total: 1, online: 1, running: 0, errors: 0 });

  it('registers, edits and changes the status of a robot', async () => {
    answer({ fleetList: fleet });
    const onFleetChange = vi.fn();
    render(<FleetManager onFleetChange={onFleetChange} />);
    await screen.findByText('Arm One');
    fireEvent.change(screen.getByPlaceholderText('Robot name'), { target: { value: ' Rover ' } });
    fireEvent.change(screen.getByDisplayValue('arm'), { target: { value: 'mobile' } });
    fireEvent.change(screen.getByPlaceholderText('Battery Wh'), { target: { value: '80' } });
    fireEvent.change(screen.getByPlaceholderText('Draw W'), { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Register' }));
    expect(await screen.findByText(/Registered "Rover" \(mobile\)/)).toBeInTheDocument();
    expect(sent('fleetRegister')).toEqual([{ name: 'Rover', type: 'mobile', batteryCapacityWh: 80, powerDrawW: 20 }]);

    fireEvent.click(await screen.findByRole('button', { name: 'Edit Arm One' }));
    fireEvent.change(screen.getByLabelText('Robot name'), { target: { value: 'Arm Two' } });
    fireEvent.change(screen.getByLabelText('Robot type'), { target: { value: 'humanoid' } });
    fireEvent.change(screen.getByLabelText('Battery capacity Wh'), { target: { value: '60' } });
    fireEvent.change(screen.getByLabelText('Power draw W'), { target: { value: '30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent('fleetUpdate')).toEqual([{ robotId: 'r1', name: 'Arm Two', type: 'humanoid', batteryCapacityWh: 60, powerDrawW: 30 }]));

    fireEvent.change(await screen.findByDisplayValue('idle'), { target: { value: 'maintenance' } });
    await waitFor(() => expect(sent('fleetUpdate').at(-1)).toEqual({ robotId: 'r1', status: 'maintenance' }));
    await waitFor(() => expect(onFleetChange).toHaveBeenCalledTimes(3));
  });

  it('refuses a nameless robot, shows why an update failed, and retries a failed load', async () => {
    answer({ fleetList: no('Fleet is unavailable') });
    render(<FleetManager />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Fleet is unavailable');
    answer({ fleetList: fleet, fleetUpdate: no('Robot is locked') });
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await screen.findByText('Arm One');
    fireEvent.click(screen.getByRole('button', { name: 'Register' }));
    expect(await screen.findByText('Robot name required')).toBeInTheDocument();
    fireEvent.change(screen.getByDisplayValue('idle'), { target: { value: 'offline' } });
    expect(await screen.findByText('Robot is locked')).toBeInTheDocument();
    expect(sent('fleetRegister')).toEqual([]);
  });
});
