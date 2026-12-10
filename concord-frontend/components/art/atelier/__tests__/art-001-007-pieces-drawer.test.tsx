// FIX-art-001 + FIX-art-007: the Studio list (PiecesDrawer) gives visible
// length feedback at the 120-character name cap, and piece Delete arms
// in the UI until confirmed — it never hides behind window.confirm.
// Red-first: before the cure there is no counter, no truncation notice,
// and the first Delete click hits window.confirm, so the second click
// never reaches the artwork-delete macro.
//
// The cap is 120, not the 150 the Dec 7 walk measured: the new-piece input
// carries maxLength={120} and the server truncates with atClean(title, 120)
// (server/domains/art.js). The Dec 7 stored-length reading (150) does not
// match the code; the no-feedback defect reproduces either way.

import React from 'react';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...a: unknown[]) => lensRunMock(...a),
}));

const PIECES = [
  { id: 'art_piece1', title: 'Piece One', width: 1280, height: 800, background: '#ffffff', thumbnail: null, layerCount: 1, strokeCount: 3, updatedAt: new Date().toISOString() },
  { id: 'art_piece2', title: 'Piece Two', width: 800, height: 1280, background: '#faf7f1', thumbnail: null, layerCount: 2, strokeCount: 5, updatedAt: new Date().toISOString() },
];

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 50)); });
const click = async (el: Element) => { await act(async () => { fireEvent.click(el); await new Promise((r) => setTimeout(r, 40)); }); };

async function mountDrawer(props: Record<string, unknown> = {}) {
  const { PiecesDrawer } = await import('../PiecesDrawer');
  const onChanged = vi.fn(async () => undefined);
  const onOpen = vi.fn();
  const onClose = vi.fn();
  const onDeletedCurrent = vi.fn();
  const v = render(
    <PiecesDrawer pieces={PIECES} current={null} onClose={onClose} onOpen={onOpen} onChanged={onChanged} onDeletedCurrent={onDeletedCurrent} {...props} />,
  );
  await settle();
  return { v, onChanged, onOpen, onClose, onDeletedCurrent };
}

afterEach(() => cleanup());
beforeEach(() => {
  lensRunMock.mockReset();
  lensRunMock.mockImplementation(async (domain: unknown, action: unknown) => {
    if (action === 'art-dashboard') {
      return { data: { ok: true, result: { artworks: 2, totalStrokes: 8, palettes: 0, referenceBoards: 0, promptOfTheDay: null } } };
    }
    if (action === 'artwork-create') {
      return { data: { ok: true, result: { artwork: { id: 'art_new1' } } } };
    }
    if (action === 'artwork-delete') {
      return { data: { ok: true, result: { deleted: 'art_piece1' } } };
    }
    return { data: { ok: true, result: {} } };
  });
});

describe('art-001 name length feedback', () => {
  it('shows a live counter and a truncation notice past the 120 cap', async () => {
    const { v } = await mountDrawer();
    const input = screen.getByLabelText('Name the new piece') as HTMLInputElement;
    await act(async () => { fireEvent.change(input, { target: { value: `FIX-art-001 probe ${'A'.repeat(134)}` } }); });
    expect(input.value.length).toBe(120);
    expect(v.container.textContent).toMatch(/120 \/ 120/);
    expect(screen.getByText(/limited to 120 characters/i)).toBeTruthy();
  });

  it('counts a short name with no truncation notice', async () => {
    const { v } = await mountDrawer();
    const input = screen.getByLabelText('Name the new piece') as HTMLInputElement;
    await act(async () => { fireEvent.change(input, { target: { value: 'Hello' } }); });
    expect(v.container.textContent).toMatch(/5 \/ 120/);
    expect(v.container.textContent).not.toMatch(/limited to 120 characters/i);
  });

  it('creates with the title sliced to 120, never the over-long entry', async () => {
    await mountDrawer();
    const input = screen.getByLabelText('Name the new piece') as HTMLInputElement;
    const longName = `FIX-art-001 probe ${'A'.repeat(134)}`;
    await act(async () => { fireEvent.change(input, { target: { value: longName } }); });
    const create = screen.getByTestId('at-create');
    await click(create);
    await waitFor(() => expect(lensRunMock).toHaveBeenCalledWith(
      'art', 'artwork-create', expect.objectContaining({ title: longName.slice(0, 120) }),
    ));
  });
});

describe('art-007 delete arms until confirm', () => {
  it('first click arms without calling the macro; second click deletes', async () => {
    const { onChanged } = await mountDrawer();
    const del = screen.getByRole('button', { name: 'Delete Piece One' });
    await click(del);
    expect(lensRunMock).not.toHaveBeenCalledWith('art', 'artwork-delete', expect.anything());
    // The armed affordance is visible in the UI — no native dialog involved.
    const confirm = screen.getByRole('button', { name: 'Confirm delete Piece One' });
    expect(confirm.textContent).toMatch(/Confirm/);
    await click(confirm);
    await waitFor(() => expect(lensRunMock).toHaveBeenCalledWith('art', 'artwork-delete', { id: 'art_piece1' }));
    expect(onChanged).toHaveBeenCalled();
  });

  it('arming a second card disarms the first; nothing deletes on arm', async () => {
    await mountDrawer();
    await click(screen.getByRole('button', { name: 'Delete Piece One' }));
    expect(screen.getByRole('button', { name: 'Confirm delete Piece One' })).toBeTruthy();
    await click(screen.getByRole('button', { name: 'Delete Piece Two' }));
    expect(screen.getByRole('button', { name: 'Confirm delete Piece Two' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Delete Piece One' })).toBeTruthy();
    expect(lensRunMock).not.toHaveBeenCalledWith('art', 'artwork-delete', expect.anything());
  });
});
