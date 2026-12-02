// B4 — marketplace listings delete: the native confirm() gate made the
// Shop Manager trash control a dead control wherever the browser dialog
// cannot resolve (walk evidence 2026-12-01: ~7 clicks, no call, no
// removal; unpublish from the same row worked). The fleet remedy is the
// shared StickyDeleteConfirm (CB-0438 clusters). This pin holds the
// behaviour: arm -> confirm sends listings-delete with the listing id;
// arm -> cancel sends nothing. On the pristine panel the confirm leg
// fails because jsdom's confirm() returns undefined and remove()
// returns before calling lensRun.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...a: unknown[]) => lensRunMock(...a),
}));

import { ListingsPanel } from '@/components/marketplace/ListingsPanel';

const LISTING = {
  id: 'lst_1', number: 'L-00001', title: 'Probe listing', slug: 'probe-listing',
  kind: 'digital_download', priceUsd: 1, currency: 'CC',
  description: 'probe', tags: [], images: [], stockQty: null,
  shippingCostUsd: 0, status: 'draft', createdAt: '2026-12-01T00:00:00Z', publishedAt: null,
};

type Call = { domain?: string; action?: string; input?: Record<string, unknown> };
const calls = () => lensRunMock.mock.calls.map((c) => c[0] as Call);
const sent = (action: string) => calls().find((c) => c.action === action);

beforeEach(() => {
  lensRunMock.mockReset();
  lensRunMock.mockImplementation(async (c: Call) => {
    if (c.action === 'listings-list') return { data: { result: { listings: [LISTING] } } };
    return { data: { ok: true, result: { deleted: true } } };
  });
});
afterEach(() => cleanup());

describe('marketplace ListingsPanel delete (sticky confirm)', () => {
  it('arm then confirm sends listings-delete with the listing id', async () => {
    render(<ListingsPanel />);
    const arm = await screen.findByRole('button', { name: 'Delete' });
    fireEvent.click(arm);
    const confirmBtn = await screen.findByRole('button', { name: 'Confirm delete' });
    expect(confirmBtn.textContent).toContain('Probe listing');
    fireEvent.click(confirmBtn);
    await waitFor(() => expect(sent('listings-delete')).toBeTruthy());
    expect(sent('listings-delete')?.input).toEqual({ id: 'lst_1' });
  });

  it('arm then cancel sends no delete', async () => {
    render(<ListingsPanel />);
    const arm = await screen.findByRole('button', { name: 'Delete' });
    fireEvent.click(arm);
    const cancel = await screen.findByRole('button', { name: 'Cancel delete' });
    fireEvent.click(cancel);
    expect(sent('listings-delete')).toBeUndefined();
    // the control re-arms to its idle state
    expect(await screen.findByRole('button', { name: 'Delete' })).toBeTruthy();
  });
});
