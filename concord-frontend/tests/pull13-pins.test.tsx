// FIX-photos-004 pin — the darkroom album row carries a two-step delete,
// wired to the lens's album-delete verb.
// ONE BIG TAP re-derivation note: this pin was rewritten at re-derivation
// to the cure that actually shipped on main (the dr('album-delete') verb,
// offered on every album row); the fallback's own implementation (the
// /api/photos/albums/:id/delete route, smart albums excluded) was
// superseded by that cure before the fallback ever fired.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

const drCalls: unknown[][] = [];
vi.mock('../components/photos/darkroom/dr', () => ({
  dr: vi.fn(async (action: string, input?: unknown) => {
    drCalls.push([action, input]);
    if (action === 'album-index') return { ok: true, result: { albums: [
      { id: 'alb_1', name: 'Probe Album', count: 2, smart: false },
      { id: 'alb_2', name: 'Smart One', count: 0, smart: true },
    ] } };
    if (action === 'library') return { ok: true, result: { photos: [], total: 0, facets: null, filter: {} } };
    if (action === 'preset-list') return { ok: true, result: { presets: [] } };
    if (action === 'album-open') return { ok: true, result: { photos: [] } };
    return { ok: true, result: {} };
  }),
  importFile: vi.fn(),
  IMPORT_TYPES: [],
  LABELS: [],
  bytes: (n: number) => String(n),
  dateOf: () => '',
  photoName: () => '',
  shutter: () => '',
}));

import { Library } from '../components/photos/darkroom/Library';

function renderLibrary(onToast: (s: string) => void) {
  return render(
    <Library
      onDevelop={() => {}}
      onChanged={() => {}}
      onToast={onToast}
      selectedId={null}
      setSelectedId={() => {}}
      copied={null}
      refreshKey={0}
    />,
  );
}

describe('FIX-photos-004 album delete', () => {
  beforeEach(() => { drCalls.length = 0; });

  it('album rows carry a Delete control', async () => {
    renderLibrary(() => {});
    expect(await screen.findByLabelText('Delete album Probe Album')).toBeTruthy();
    expect(await screen.findByLabelText('Delete album Smart One')).toBeTruthy();
  });

  it('the delete arms first, then confirms through the album-delete verb and toasts', async () => {
    const toasts: string[] = [];
    renderLibrary((s) => toasts.push(s));
    fireEvent.click(await screen.findByLabelText('Delete album Probe Album'));
    const confirm = await screen.findByTestId('dr-album-delete-confirm');
    expect(drCalls.some((c) => c[0] === 'album-delete')).toBe(false);
    fireEvent.click(confirm);
    await waitFor(() => expect(drCalls.some((c) => c[0] === 'album-delete' && (c[1] as { albumId?: string })?.albumId === 'alb_1')).toBe(true));
    await waitFor(() => expect(toasts.some((t) => /Album deleted/.test(t) && /photos are kept/.test(t))).toBe(true));
  });
});
