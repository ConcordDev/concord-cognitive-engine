// B4 — marketplace shipping-profiles delete: same native-dialog
// dead-control class as the listings fix (ShippingProfilesPanel.remove
// gated on window.confirm()). Pin: arm -> confirm sends
// shipping-profiles-delete with the profile id and the confirm names
// the profile; arm -> cancel sends nothing. Pristine panel fails the
// confirm leg (jsdom confirm() returns undefined).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...a: unknown[]) => lensRunMock(...a),
}));

import { ShippingProfilesPanel } from '@/components/marketplace/ShippingProfilesPanel';

const PROFILE = {
  id: 'shp_1', number: 'S-00001', name: 'Probe Profile', originCountry: 'US',
  processingDaysMin: 1, processingDaysMax: 3, zones: [], createdAt: '2026-12-01T00:00:00Z',
};

type Call = { domain?: string; action?: string; input?: Record<string, unknown> };
const norm = (c: unknown[]): Call => {
  const a = c as [unknown, unknown, unknown];
  if (typeof a[0] === 'object' && a[0] !== null) return a[0] as Call;
  return { domain: a[0] as string, action: a[1] as string, input: a[2] as Record<string, unknown> };
};
const calls = () => lensRunMock.mock.calls.map(norm);
const sent = (action: string) => calls().find((c) => c.action === action);

beforeEach(() => {
  lensRunMock.mockReset();
  lensRunMock.mockImplementation(async (...a: unknown[]) => {
    const c = norm(a);
    if (c.action === 'shipping-profiles-list') return { data: { ok: true, result: { profiles: [PROFILE] } } };
    return { data: { ok: true, result: { deleted: true } } };
  });
});
afterEach(() => cleanup());

describe('marketplace ShippingProfilesPanel delete (sticky confirm)', () => {
  it('arm then confirm sends shipping-profiles-delete with the profile id', async () => {
    render(<ShippingProfilesPanel />);
    const arm = await screen.findByRole('button', { name: 'Delete profile' });
    fireEvent.click(arm);
    const confirmBtn = await screen.findByRole('button', { name: 'Confirm delete' });
    expect(confirmBtn.textContent).toContain('Probe Profile');
    fireEvent.click(confirmBtn);
    await waitFor(() => expect(sent('shipping-profiles-delete')).toBeTruthy());
    expect(sent('shipping-profiles-delete')?.input).toEqual({ id: 'shp_1' });
  });

  it('arm then cancel sends no delete', async () => {
    render(<ShippingProfilesPanel />);
    const arm = await screen.findByRole('button', { name: 'Delete profile' });
    fireEvent.click(arm);
    const cancel = await screen.findByRole('button', { name: 'Cancel delete' });
    fireEvent.click(cancel);
    expect(sent('shipping-profiles-delete')).toBeUndefined();
    expect(await screen.findByRole('button', { name: 'Delete profile' })).toBeTruthy();
  });
});
