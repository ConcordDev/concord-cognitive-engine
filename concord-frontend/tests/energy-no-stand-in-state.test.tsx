/**
 * Energy: rate lookups start with no state picked (they used to open on California
 * for everyone), offer every state, and can't run until one is chosen.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';

vi.mock('@/lib/api/client', () => ({ apiHelpers: { lens: { run: vi.fn(async () => ({ data: { ok: true, result: {} } })) } }, lensRun: vi.fn(), api: { get: vi.fn(), post: vi.fn() } }));

import { EiaPanel } from '@/components/energy/EiaPanel';

describe('Energy rates state picker', () => {
  it('opens on "Pick a state", lists every state, and waits for a pick', () => {
    render(<QueryClientProvider client={new QueryClient()}><EiaPanel /></QueryClientProvider>);
    const pick = screen.getByRole('combobox', { name: 'State' }) as HTMLSelectElement;
    expect(pick.value).toBe('');
    expect(Array.from(pick.options).map((o) => o.value)).toEqual(expect.arrayContaining(['NY', 'WY', 'DC', 'US']));
    const load = screen.getByRole('button', { name: 'Load rates' });
    expect(load).toBeDisabled();
    fireEvent.change(pick, { target: { value: 'NY' } });
    expect(load).toBeEnabled();
  });
});
