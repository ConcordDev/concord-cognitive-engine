/**
 * CO-F1 (frontend half) — the collab editor scrambled typed text
 * (Review 5, Pair 3 Draw 5, 2026-12-03). The server half (op text
 * was trimmed, deleting spaces) is pinned in
 * server/tests/collab-docop-text-cof1.test.js. This half is the
 * ordering mechanism: doc ops are POSITIONAL — an op's pos is only
 * meaningful against the text produced by every op sent before it —
 * but onTextChange fired one docOp request per keystroke without
 * waiting, so concurrent requests could reach the server out of
 * order and the op log replayed them in that wrong order forever.
 *
 * The cure serializes the sends through a promise chain: an op is
 * sent only after the previous op's response has landed. This pin
 * holds the docOp mock's responses open and fires three rapid
 * keystrokes: on the cured component exactly ONE docOp is ever in
 * flight and the ops start in author order (a@0, b@1, c@2); on the
 * pre-cure component all three start at once.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, waitFor, act, cleanup } from '@testing-library/react';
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

interface PendingOp { input: Record<string, unknown>; resolve: (v: unknown) => void }
const pending: PendingOp[] = [];
const started: Array<Record<string, unknown>> = [];
let inFlight = 0;
let maxInFlight = 0;
let lamportCounter = 0;

function docOpResponse(input: Record<string, unknown>) {
  inFlight++;
  maxInFlight = Math.max(maxInFlight, inFlight);
  started.push(input);
  return new Promise((resolve) => {
    pending.push({
      input,
      resolve: (v) => { inFlight--; resolve(v); },
    });
  });
}

function settleNextOp() {
  const p = pending.shift();
  if (!p) throw new Error('no pending docOp to settle');
  lamportCounter++;
  p.resolve({ data: { ok: true, result: { lamport: lamportCounter, text: '' } } });
}

beforeEach(() => {
  pending.length = 0;
  started.length = 0;
  inFlight = 0;
  maxInFlight = 0;
  lamportCounter = 0;
  lensRunMock.mockReset();
  lensRunMock.mockImplementation((domain: string, action: string, input: Record<string, unknown>) => {
    if (domain === 'collab' && action === 'docList') {
      return Promise.resolve({
        data: {
          ok: true,
          result: {
            documents: [{ id: 'doc_1', title: 'Probe Doc', ownerId: 'user_a', isOwner: true, tier: 'edit', opCount: 0, snapshotCount: 0, updatedAt: Date.now(), createdAt: Date.now() }],
            total: 1,
          },
        },
      });
    }
    if (domain === 'collab' && action === 'docState') {
      return Promise.resolve({ data: { ok: true, result: { text: '', lamport: 0, ops: [], presence: [], opCount: 0, tier: 'edit', canEdit: true, canComment: true, updatedAt: Date.now() } } });
    }
    if (domain === 'collab' && action === 'docOp') return docOpResponse(input);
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

describe('CO-F1 — doc ops are sent in author order, one at a time', () => {
  it('three rapid keystrokes never overlap in flight and start a@0, b@1, c@2', async () => {
    const { getByText, getByPlaceholderText } = render(<CollabDocWorkspace />);
    await waitFor(() => expect(getByText('Probe Doc')).toBeInTheDocument());
    await act(async () => { fireEvent.click(getByText('Probe Doc')); });
    const ta = await waitFor(() => getByPlaceholderText(/Start typing/));

    // Three keystrokes in one burst, no responses settled yet.
    await act(async () => {
      fireEvent.change(ta, { target: { value: 'a' } });
      fireEvent.change(ta, { target: { value: 'ab' } });
      fireEvent.change(ta, { target: { value: 'abc' } });
    });

    // The cure: only the first op has started; the rest are queued.
    expect(started.length).toBe(1);
    expect(maxInFlight).toBe(1);

    await act(async () => { settleNextOp(); });
    await waitFor(() => expect(started.length).toBe(2));
    await act(async () => { settleNextOp(); });
    await waitFor(() => expect(started.length).toBe(3));
    await act(async () => { settleNextOp(); });

    expect(maxInFlight).toBe(1);
    expect(started.map((s) => [s.type, s.pos, s.text])).toEqual([
      ['insert', 0, 'a'],
      ['insert', 1, 'b'],
      ['insert', 2, 'c'],
    ]);
  });
});
