// Automotive S3 pin — staged fill-up/repair rows must survive the
// panel unmounting (view round-trip) instead of evaporating.
//
// Failure shape (R2 batch check part 2, 2026-12-03): rows filled and
// analyzed, then Garage → Service & tools round-trip returned every
// row empty. The cure persists the staged rows on the lens-state
// store and restores them on mount.
import React from 'react';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render as rtlRender, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@/lib/api/client', () => ({
  apiHelpers: { lens: { runDomain: vi.fn(async () => ({ data: { ok: true, result: {} } })) } },
}));
vi.mock('@/components/dtu/SaveAsDtuButton', () => ({ SaveAsDtuButton: () => <button>save-as-dtu</button> }));

import { FuelRepairPanel } from '@/components/automotive/FuelRepairPanel';
import { clearLensState } from '@/lib/lens-state-persistence';

const render = (ui: React.ReactElement) => rtlRender(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>,
);
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 15)); });
const numberInputs = () => Array.from(document.querySelectorAll('input[type="number"]')) as HTMLInputElement[];

afterEach(() => cleanup());
beforeEach(() => { clearLensState('automotive'); });

describe('Automotive S3 — staged rows persist across unmount', () => {
  it('typed fill-up and repair rows are restored after unmount + remount', async () => {
    const first = render(<FuelRepairPanel />);
    await settle();
    // Fill-up row 1: mileage is the first number input, gallons second.
    fireEvent.change(numberInputs()[0], { target: { value: '10000' } });
    fireEvent.change(numberInputs()[1], { target: { value: '10' } });
    fireEvent.change(screen.getByPlaceholderText('Repair name'), { target: { value: 'PR2AUTO-PROBE repair' } });
    await settle();
    first.unmount();

    render(<FuelRepairPanel />);
    await settle();
    expect(numberInputs()[0].value).toBe('10000');
    expect(numberInputs()[1].value).toBe('10');
    expect((screen.getByPlaceholderText('Repair name') as HTMLInputElement).value).toBe('PR2AUTO-PROBE repair');
  });

  it('a corrupted stored value falls back to blank rows, never crashes', async () => {
    window.localStorage.setItem('concord-lens-ui-state', JSON.stringify({
      automotive: { state: { fuelRepair: { fillups: 'nope', repairs: [42], shopRate: 'x' } }, savedAt: Date.now() },
    }));
    render(<FuelRepairPanel />);
    await settle();
    expect(numberInputs()[0].value).toBe('');
    expect(screen.getByPlaceholderText('Repair name')).toBeTruthy();
  });
});
