// Automotive S3 outputs-half pin — computed outputs must stand
// after a view round-trip / reload, not reset while the staged
// values persist.
//
// Failure shape (R2 S2/S3 re-walk, 2026-12-04): staged row values
// persisted across navigation and reload, but the fuel/repair
// output panels returned to "Analyze to compute." The cure
// re-derives the outputs from the restored inputs on mount.
import React from 'react';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render as rtlRender, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const runDomain = vi.hoisted(() => vi.fn(async (_domain: string, action: string) => (
  action === 'fuelEfficiency'
    ? { data: { ok: true, result: { avgMPG: 31.6, bestMPG: 31.6, worstMPG: 31.6, costPerMile: 0.11, totalGallons: 19.5, totalFuelCost: 68.25, readings: [] } } }
    : { data: { ok: true, result: { totalWithTax: 480, subtotalParts: 200, subtotalLabor: 280, tax: 0, repairs: [{ repair: 'PR2AUTO-PROBE repair', partsCost: 200, laborHours: 2, laborRate: 140, laborCost: 280, total: 480, priority: 'medium' }] } } }
)));
vi.mock('@/lib/api/client', () => ({ apiHelpers: { lens: { runDomain } } }));
vi.mock('@/components/dtu/SaveAsDtuButton', () => ({ SaveAsDtuButton: () => <button>save-as-dtu</button> }));

import { FuelRepairPanel } from '@/components/automotive/FuelRepairPanel';
import { clearLensState } from '@/lib/lens-state-persistence';

const render = (ui: React.ReactElement) => rtlRender(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>,
);
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 40)); });
const numberInputs = () => Array.from(document.querySelectorAll('input[type="number"]')) as HTMLInputElement[];

afterEach(() => cleanup());
beforeEach(() => { clearLensState('automotive'); runDomain.mockClear(); });

describe('Automotive S3 — computed outputs stand after remount', () => {
  it('outputs re-derive from restored inputs without a second Analyze click', async () => {
    const first = render(<FuelRepairPanel />);
    await settle();
    fireEvent.change(numberInputs()[0], { target: { value: '10000' } });
    fireEvent.change(numberInputs()[1], { target: { value: '10' } });
    fireEvent.change(numberInputs()[3], { target: { value: '10300' } });
    fireEvent.change(numberInputs()[4], { target: { value: '9.5' } });
    fireEvent.change(screen.getByPlaceholderText('Repair name'), { target: { value: 'PR2AUTO-PROBE repair' } });
    fireEvent.change(numberInputs()[7], { target: { value: '200' } });
    fireEvent.change(numberInputs()[8], { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: /analyze/i }));
    await settle();
    expect(screen.getAllByText('31.6').length).toBeGreaterThan(0);
    expect(screen.getAllByText('$480')[0]).toBeTruthy();
    first.unmount();

    render(<FuelRepairPanel />);
    await settle();
    expect(screen.getAllByText('31.6').length).toBeGreaterThan(0);
    expect(screen.getAllByText('$480')[0]).toBeTruthy();
  });

  it('blank restored state does not auto-analyze', async () => {
    render(<FuelRepairPanel />);
    await settle();
    expect(runDomain).not.toHaveBeenCalled();
    expect(screen.getAllByText('Analyze to compute.').length).toBe(2);
  });
});
