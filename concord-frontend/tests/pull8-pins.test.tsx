// Pull-8 FE pin (CB-1451 REOPENED slice, B7):
//  - FIX-logistics-006: the Shipments create form surfaces refusals —
//    a blank origin/destination names itself, and a server refusal
//    renders its message with the form staying open. On pristine
//    bytes both legs are silent (blank returns without a word; a
//    refusal is swallowed while the form resets and closes).
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

const createResult: { current: unknown } = { current: { data: { ok: true, result: {} } } };
vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(({ action }: { action: string }) => {
    if (action === 'shipments-list') return Promise.resolve({ data: { ok: true, result: { shipments: [] } } });
    if (action === 'shipments-create') return Promise.resolve(createResult.current);
    return Promise.resolve({ data: { ok: true, result: {} } });
  }),
}));
vi.mock('next/dynamic', () => ({ default: () => () => null }));

import { ShipmentsPanel } from '@/components/logistics/ShipmentsPanel';

describe('FIX-logistics-006 — Shipment create surfaces refusals', () => {
  it('blank origin/destination names itself instead of failing silently', async () => {
    render(<ShipmentsPanel createSignal={1} />);
    fireEvent.click(screen.getByRole('button', { name: /^Create$/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Origin and destination are required.');
  });

  it('a server refusal renders its message and the form stays open', async () => {
    createResult.current = { data: { ok: false, error: 'invalid_input', message: 'Estimated delivery must be a valid date.' } };
    const { container } = render(<ShipmentsPanel createSignal={1} />);
    fireEvent.change(container.querySelector('input[placeholder="Origin"]')!, { target: { value: 'RW Origin' } });
    fireEvent.change(container.querySelector('input[placeholder="Destination"]')!, { target: { value: 'RW Dest' } });
    fireEvent.change(container.querySelector('input[placeholder="Weight lbs"]')!, { target: { value: '120' } });
    fireEvent.click(screen.getByRole('button', { name: /^Create$/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Estimated delivery must be a valid date.');
    await waitFor(() => expect(container.querySelector('input[placeholder="Origin"]')).not.toBeNull());
  });
});
