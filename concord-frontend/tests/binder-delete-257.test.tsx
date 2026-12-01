/**
 * NT-dtus-binder_delete-257 — gate (flagged per BUILDER-RULES-V1 s.6:
 * fixer-authored).
 *
 * The Binder card Delete gated on window.confirm — a native dialog. Where
 * dialogs are dismissed or suppressed the click silently did nothing and
 * the card stood (the live walk's evidence, two passes). The confirmation
 * is inline now: the first click arms the button in words, the second
 * performs the delete through DELETE /api/dtus/:id.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const lensRun = vi.fn();
const apiDelete = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a), api: { delete: (...a: unknown[]) => apiDelete(...a), patch: vi.fn() } }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/components/lens/LensAgentFab', () => ({ default: () => null }));
vi.mock('@/components/dtus/WorkbenchPanel', () => ({ WorkbenchPanel: () => null }));
vi.mock('@/components/dtus/OpsPanel', () => ({ OpsPanel: () => null }));
vi.mock('@/components/dtus/TrendingDtus', () => ({ TrendingDtus: () => null }));
vi.mock('@/components/dtu/DTUQuickCreate', () => ({ DTUQuickCreate: () => null }));

import { Binder } from '@/components/dtus/binder/Binder';

const design = { frame: 'plain', palette: 'paper', accent: null, layout: 'art-top', typeface: 'serif', subtitle: null, coverDtuId: null, coverMediaId: null };
const cardA = {
  id: 'a', title: 'Card a', summary: 'A summary.', shelf: 'knowledge', shelfReason: 'an explanation', kind: 'user_authored', domain: 'engineering',
  tier: 'regular', image: null, design, owner: 'me', isMine: true, published: false, check: null, foil: false, needsCheck: false, cites: 0, builtOn: 0, createdAt: '2026-11-20T00:00:00Z',
};
const back = { claims: [], definitions: [], body: null, tags: [], sources: [], receipt: null, parents: [], children: [], publishBlock: null };
const env = (result: unknown) => ({ data: { ok: true, result } });

beforeEach(() => {
  lensRun.mockReset();
  apiDelete.mockReset();
  apiDelete.mockResolvedValue({});
  window.history.replaceState({}, '', '/lenses/dtus?card=a');
  lensRun.mockImplementation(async (_d: string, action: string) => {
    if (action === 'card-get') return env({ card: cardA, back });
    if (action === 'card-connections') return env({ connections: [] });
    return env({});
  });
});
afterEach(cleanup);

describe('NT-dtus-binder_delete-257: the Binder card Delete', () => {
  it('the first click arms an inline confirmation in words and deletes nothing', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<Binder />);
    await screen.findByTestId('bd-stage');
    fireEvent.click(screen.getByRole('button', { name: 'Delete Card a' }));
    const arm = await screen.findByRole('button', { name: 'Confirm delete of Card a' });
    expect(arm.textContent).toMatch(/Delete “Card a”\? It leaves your binder for good — click again to confirm/);
    expect(apiDelete).not.toHaveBeenCalled();
    expect(confirmSpy).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
  });

  it('the second click deletes through the existing route and leaves the card', async () => {
    render(<Binder />);
    await screen.findByTestId('bd-stage');
    fireEvent.click(screen.getByRole('button', { name: 'Delete Card a' }));
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'Confirm delete of Card a' })); });
    expect(apiDelete).toHaveBeenCalledTimes(1);
    expect(apiDelete).toHaveBeenCalledWith('/api/dtus/a');
    await waitFor(() => expect(window.location.search).toBe(''));
  });
});
