/// <reference types="@testing-library/jest-dom/vitest" />
// Gate test for FIX-logistics-008, panel leg (post-queue) —
// FIXER-AUTHORED, flagged per BUILDER-RULES-V1 §6 (tests/fixtures are
// read-only to the fixer; this file is offered as gate evidence).
//
// The create form had no items field. It now carries an Items section
// (Add item → description + quantity rows) whose rows ride the
// shipments-create call, and a stored shipment's items render in its
// list row. On the pristine panel there is no Add item control and
// this test fails. The server leg is gated separately in
// server/tests/logistics-shipment-items-008.test.js.
//
// Run: ./node_modules/.bin/vitest run tests/logistics-shipment-items-008.test.tsx

import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const lensRun = vi.fn(async () => ({ data: { ok: true, result: { shipments: [] }, error: null } }));
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));
vi.mock('next/dynamic', () => ({ default: () => () => null }));

import { ShipmentsPanel } from '@/components/logistics/ShipmentsPanel';

describe('FIX-logistics-008 — the create form records line items', () => {
  it('an item row rides the shipments-create call', async () => {
    render(<ShipmentsPanel />);
    fireEvent.click(screen.getByRole('button', { name: /^add$/i }));
    fireEvent.click(await screen.findByRole('button', { name: /add item/i }));

    fireEvent.change(screen.getByLabelText('Item description'), { target: { value: 'Crated pumps' } });
    fireEvent.change(screen.getByLabelText('Item quantity'), { target: { value: '2' } });
    fireEvent.change(screen.getByPlaceholderText('Origin'), { target: { value: 'Poughkeepsie' } });
    fireEvent.change(screen.getByPlaceholderText('Destination'), { target: { value: 'Albany' } });
    fireEvent.change(screen.getByPlaceholderText('Weight lbs'), { target: { value: '120' } });
    fireEvent.click(screen.getByRole('button', { name: /^create$/i }));

    await vi.waitFor(() => {
      const call = lensRun.mock.calls.map((c) => c[0]).find((a) => a.action === 'shipments-create');
      expect(call).toBeTruthy();
      expect(call.input.items).toEqual([{ description: 'Crated pumps', quantity: 2 }]);
    });
  });
});
