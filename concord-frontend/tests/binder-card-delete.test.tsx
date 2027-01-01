// FIX-ml-011 pin: the Binder card delete rides an inline two-step confirm,
// never window.confirm (which silently no-ops where native dialogs are
// suppressed). Confirming calls the DTU delete endpoint and leaves the card.
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const apiDelete = vi.hoisted(() => vi.fn());
const writeAddress = vi.hoisted(() => vi.fn());
const order = vi.hoisted(() => [] as string[]);
const CARD = { id: 'dtu_test1', title: 'T4 Model DTU Test', summary: 's', shelf: 'works', shelfReason: 'r', isMine: true, owner: 'me', published: false, cites: 0, builtOn: 0, check: null, needsCheck: false, kind: 'record', domain: 'ml', tier: 'regular', image: null, design: { frame: 'plain', palette: 'ink', accent: null, layout: 'std', typeface: 'serif', subtitle: null, coverDtuId: null, coverMediaId: null }, foil: false, createdAt: null };
vi.mock('@/lib/api/client', () => ({ api: { delete: (...a: unknown[]) => apiDelete(...a), get: vi.fn(async () => ({ data: {} })), post: vi.fn(async () => ({ data: {} })) } }));
vi.mock('@/components/dtus/binder/bd', () => ({
  BINDER_CHANGED: 'bd:changed',
  SHELF: { works: { label: 'Works', one: 'work', ink: '#fff', blurb: '' } },
  bd: vi.fn(async (action: string) => {
    if (action === 'card-get') return { ok: true, result: { card: CARD, back: { publishBlock: null, body: 'b', sources: [], claims: [], definitions: [], tags: [], receipt: null, parents: [], children: [] } }, error: null };
    if (action === 'card-connections') return { ok: true, result: { connections: [] }, error: null };
    return { ok: true, result: {}, error: null };
  }),
  changed: () => { order.push('changed'); },
  says: (r: { error: string | null }) => r.error || 'That did not work.',
  writeAddress: (...a: unknown[]) => { order.push('closed'); return writeAddress(...a); },
}));
vi.mock('@/components/dtus/binder/CardFace', () => ({ CardFace: () => <div>card face</div> }));
vi.mock('@/components/dtus/binder/Designer', () => ({ Designer: () => <div>designer</div> }));

import { CardStage } from '@/components/dtus/binder/CardStage';

beforeEach(() => {
  vi.clearAllMocks();
  order.length = 0;
  apiDelete.mockResolvedValue({ data: { ok: true } });
});

describe('binder card delete (FIX-ml-011)', () => {
  it('arms an inline confirm and deletes only on confirm', async () => {
    const confirmSpy = vi.fn(() => true);
    Object.defineProperty(window, 'confirm', { value: confirmSpy, configurable: true });
    render(<CardStage id="dtu_test1" onFuse={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete T4 Model DTU Test' }));
    // The arm step must NOT delete and must NOT consult window.confirm.
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(apiDelete).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm delete T4 Model DTU Test' }));
    await waitFor(() => expect(apiDelete).toHaveBeenCalledWith('/api/dtus/dtu_test1'));
    await waitFor(() => expect(writeAddress).toHaveBeenCalledWith({ card: null }));
    // The card closes before the shelf reloads, so nothing asks for the deleted card.
    expect(order).toEqual(['closed', 'changed']);
  });

  it('cancel leaves the card undeleted', async () => {
    render(<CardStage id="dtu_test1" onFuse={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete T4 Model DTU Test' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel delete' }));
    expect(apiDelete).not.toHaveBeenCalled();
    expect(await screen.findByRole('button', { name: 'Delete T4 Model DTU Test' })).toBeTruthy();
  });
});
