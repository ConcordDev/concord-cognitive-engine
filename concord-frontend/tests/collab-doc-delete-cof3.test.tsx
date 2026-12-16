/**
 * CO-F3 (frontend half) — a collab document had no delete control
 * anywhere (Review 5, Pair 3 Draw 5, 2026-12-03). The server half
 * (the docDelete macro, owner-only) is pinned in
 * server/tests/collab-doc-delete-cof3.test.js. This half pins the
 * surface: an owned document's list row carries a Delete control
 * with the two-step inline confirm, the second click calls
 * collab.docDelete and the list reloads without the document; a
 * document the caller does not own shows no delete control. On the
 * pre-cure component no Delete control exists and the tests fail.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, waitFor, cleanup } from '@testing-library/react';
import React from 'react';

vi.mock('@/lib/hooks/useYjsDoc', () => ({
  useYjsDoc: () => ({ doc: null, synced: false, socketReady: false, resetVersion: 0 }),
}));
vi.mock('@/components/viz', () => ({ TimelineView: () => null }));
vi.mock('lucide-react', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const make = (name: string) => {
    const Icon = React.forwardRef<SVGSVGElement, Record<string, unknown>>((props, ref) =>
      React.createElement('span', { 'data-testid': `icon-${name}`, ref, ...props }));
    Icon.displayName = name;
    return Icon;
  };
  return new Proxy(actual, { get: (target, prop: string) => (prop in target ? make(prop) : (target as Record<string, unknown>)[prop]) });
});

const lensRunMock = vi.fn();
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRunMock(...args),
}));

import { CollabDocWorkspace } from '@/components/collab/CollabDocWorkspace';

let docsFixture: Array<{ id: string; title: string; isOwner: boolean }> = [];

function docListResponse() {
  return {
    data: {
      ok: true,
      result: {
        documents: docsFixture.map((d) => ({
          id: d.id, title: d.title, ownerId: d.isOwner ? 'user_a' : 'user_b', isOwner: d.isOwner,
          tier: 'edit', opCount: 3, snapshotCount: 1, updatedAt: Date.now(), createdAt: Date.now(),
        })),
        total: docsFixture.length,
      },
    },
  };
}

beforeEach(() => {
  docsFixture = [{ id: 'doc_1', title: 'My Doc', isOwner: true }];
  lensRunMock.mockReset();
  lensRunMock.mockImplementation((domain: string, action: string) => {
    if (domain === 'collab' && action === 'docList') return Promise.resolve(docListResponse());
    if (domain === 'collab' && action === 'docDelete') {
      docsFixture = [];
      return Promise.resolve({ data: { ok: true, result: { deleted: 'doc_1' } } });
    }
    if (domain === 'collab' && action === 'notifications') {
      return Promise.resolve({ data: { ok: true, result: { notifications: [], unread: 0 } } });
    }
    if (domain === 'collab' && action === 'presenceState') {
      return Promise.resolve({ data: { ok: true, result: { presence: [], online: 0, following: null, followTarget: null } } });
    }
    return Promise.resolve({ data: { ok: true, result: null } });
  });
});
afterEach(() => { cleanup(); });

describe('CO-F3 — documents have a delete control', () => {
  it('an owned row deletes through the two-step confirm and the list reloads empty', async () => {
    const { getByLabelText, getByText, queryByText } = render(<CollabDocWorkspace />);
    await waitFor(() => expect(getByText('My Doc')).toBeInTheDocument());

    fireEvent.click(getByLabelText('Delete My Doc'));
    const confirmBtn = await waitFor(() => getByLabelText('Confirm delete My Doc'));
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      const del = lensRunMock.mock.calls.find((c) => c[0] === 'collab' && c[1] === 'docDelete');
      expect(del).toBeTruthy();
      expect(del?.[2]).toEqual({ docId: 'doc_1' });
    });
    await waitFor(() => expect(queryByText('My Doc')).toBeNull());
  });

  it('a document the caller does not own shows no delete control', async () => {
    docsFixture = [{ id: 'doc_2', title: 'Their Doc', isOwner: false }];
    const { getByText, queryByLabelText } = render(<CollabDocWorkspace />);
    await waitFor(() => expect(getByText('Their Doc')).toBeInTheDocument());
    expect(queryByLabelText('Delete Their Doc')).toBeNull();
  });
});
