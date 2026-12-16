// B4 — marketplace coupons delete: same native-dialog dead-control class
// as the listings fix (CouponsPanel.remove gated on window.confirm()).
// Pin: arm -> confirm sends coupons-delete with the coupon id and the
// confirm names the coupon code; arm -> cancel sends nothing. Pristine
// panel fails the confirm leg (jsdom confirm() returns undefined).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...a: unknown[]) => lensRunMock(...a),
}));

import { CouponsPanel } from '@/components/marketplace/CouponsPanel';

const COUPON = {
  id: 'cpn_1', number: 'C-00001', code: 'PROBE10', kind: 'percent', amount: 10,
  tiers: [], buyQty: 0, getQty: 0, minOrderUsd: 0, maxRedemptions: 0,
  startsAt: '', endsAt: '', active: true, live: true, redemptions: 0,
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
    if (c.action === 'coupons-list') return { data: { ok: true, result: { coupons: [COUPON] } } };
    return { data: { ok: true, result: { deleted: true } } };
  });
});
afterEach(() => cleanup());

describe('marketplace CouponsPanel delete (sticky confirm)', () => {
  it('arm then confirm sends coupons-delete with the coupon id', async () => {
    render(<CouponsPanel />);
    const arm = await screen.findByRole('button', { name: 'Delete coupon' });
    fireEvent.click(arm);
    const confirmBtn = await screen.findByRole('button', { name: 'Confirm delete' });
    expect(confirmBtn.textContent).toContain('PROBE10');
    fireEvent.click(confirmBtn);
    await waitFor(() => expect(sent('coupons-delete')).toBeTruthy());
    expect(sent('coupons-delete')?.input).toEqual({ id: 'cpn_1' });
  });

  it('arm then cancel sends no delete', async () => {
    render(<CouponsPanel />);
    const arm = await screen.findByRole('button', { name: 'Delete coupon' });
    fireEvent.click(arm);
    const cancel = await screen.findByRole('button', { name: 'Cancel delete' });
    fireEvent.click(cancel);
    expect(sent('coupons-delete')).toBeUndefined();
    expect(await screen.findByRole('button', { name: 'Delete coupon' })).toBeTruthy();
  });
});
