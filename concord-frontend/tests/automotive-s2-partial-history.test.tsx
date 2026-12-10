// Automotive S2 pin — a VIN whose NHTSA decode carries no model must
// still pull an honest partial History report.
//
// Failure shape (R2 batch check part 1, 2026-12-03): the explicit
// History pull refuses "make, model, year required" for the example
// VIN's model-less decode, and the surface then reads as if recalls
// were checked and empty. The recall search legitimately requires
// the triple; the cure is a partial-decode report path — skip the
// recall leg, name it not-checked, never claim zero recalls.
import React from 'react';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render as rtlRender, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const runDomain = vi.fn();
const VIN = '1HGBH41JXMN109186';
const PARTIAL_DECODE = { vin: VIN, make: 'HONDA', year: 1991, manufacturer: 'AMERICAN HONDA MOTOR CO., INC.', vehicleType: 'PASSENGER CAR' };

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async () => ({ data: { ok: true, result: { reports: [] } } })),
  apiHelpers: { lens: { runDomain: (...a: unknown[]) => runDomain(...a) } },
}));
vi.mock('@/components/dtu/SaveAsDtuButton', () => ({ SaveAsDtuButton: () => <button>save-as-dtu</button> }));

import { VehicleHistory } from '@/components/automotive/VehicleHistory';

const render = (ui: React.ReactElement) => rtlRender(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>,
);
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 15)); });

afterEach(() => cleanup());
beforeEach(() => {
  runDomain.mockReset();
  runDomain.mockImplementation(async (_d: string, action: string) => {
    if (action === 'vin-decode') return { data: { ok: true, result: PARTIAL_DECODE } };
    if (action === 'maintenanceSchedule') return { data: { ok: true, result: { mileage: 100000, services: [], allCaughtUp: true } } };
    return { data: { ok: true, result: { recalls: [] } } };
  });
});

describe('Automotive S2 — partial-decode History report', () => {
  it('model-less decode pulls a partial report: no recall call, not-checked named, no false zero', async () => {
    const view = render(<VehicleHistory />);
    await settle();
    fireEvent.change(screen.getAllByRole('textbox')[0], { target: { value: VIN } });
    const odo = document.querySelector('input[type="number"]') as HTMLInputElement;
    fireEvent.change(odo, { target: { value: '100000' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Pull report/i })); });
    await settle();

    const actions = runDomain.mock.calls.map((c) => c[1]);
    expect(actions).toContain('vin-decode');
    expect(actions).not.toContain('recall-lookup');
    expect(view.container.textContent).toMatch(/Partial report/i);
    expect(view.container.textContent).toMatch(/not checked/i);
    expect(view.container.textContent).not.toMatch(/No active recalls/i);
    expect(view.container.textContent).toMatch(/1991 HONDA/);
  });

  it('odometer 0 skips the maintenance leg instead of refusing the pull', async () => {
    const view = render(<VehicleHistory />);
    await settle();
    fireEvent.change(screen.getAllByRole('textbox')[0], { target: { value: VIN } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Pull report/i })); });
    await settle();
    const actions = runDomain.mock.calls.map((c) => c[1]);
    expect(actions).not.toContain('maintenanceSchedule');
    expect(view.container.textContent).toMatch(/Partial report/i);
  });
});
