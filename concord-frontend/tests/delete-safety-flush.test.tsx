/**
 * Delete-safety flush — leaving is a commit, not a cancel
 * (FIX-manufacturing-008, ported to the Docs and World Model stores).
 *
 * The undo window's original failure direction: a hard reload inside
 * the window dropped the pending commit silently — the item the UI
 * had already shown as gone came back, with no notice. Manufacturing's
 * store cured it by flushing every pending commit when the page is
 * hidden or unloaded; these pins hold the same behaviour for the two
 * sibling stores that still dropped the commit:
 *   PAGEHIDE — a pending delete commits at once, without outwaiting
 *     the window; the receipt lands on done.
 *   VISIBILITY — hiding the page flushes the same way.
 *   UNDO STILL WINS — an undone delete is not flushed; a later
 *     pagehide commits nothing.
 *   WINDOW UNCHANGED — staying put still commits at the lapse, once.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from '@testing-library/react';

import * as docsStore from '@/components/docs/delete-safety-store';
import * as wmStore from '@/components/worldmodel/delete-safety-store';

const stores = [
  ['docs', docsStore],
  ['worldmodel', wmStore],
] as const;

beforeEach(() => {
  vi.useFakeTimers();
  docsStore.resetDeleteSafetyForTests();
  wmStore.resetDeleteSafetyForTests();
});
afterEach(() => { vi.useRealTimers(); });

function setVisibility(state: string) {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
}

describe.each(stores)('%s store — flush on leave', (_name, store) => {
  it('pagehide commits a pending delete at once, without outwaiting the window', async () => {
    const commit = vi.fn().mockResolvedValue(undefined);
    store.requestDelete({ key: 'k1', label: 'Spec', commit });
    expect(commit).not.toHaveBeenCalled();

    await act(async () => { window.dispatchEvent(new Event('pagehide')); });
    expect(commit).toHaveBeenCalledTimes(1);
    expect(store.isDeletePending('k1')).toBe(false);
    expect(store.getDeleteSafetySnapshot().receipt).toMatchObject({ phase: 'done', label: 'Spec' });

    // The window timer was cleared: advancing past it commits nothing more.
    await act(async () => { await vi.advanceTimersByTimeAsync(store.DELETE_UNDO_WINDOW_MS * 2); });
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it('hiding the page (visibilitychange) flushes the same way', async () => {
    const commit = vi.fn().mockResolvedValue(undefined);
    store.requestDelete({ key: 'k2', label: 'Spec', commit });
    setVisibility('hidden');
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(commit).toHaveBeenCalledTimes(1);
    setVisibility('visible');
  });

  it('an undone delete is not flushed — a later pagehide commits nothing', async () => {
    const commit = vi.fn().mockResolvedValue(undefined);
    store.requestDelete({ key: 'k3', label: 'Spec', commit });
    store.undoDelete('k3');
    await act(async () => { window.dispatchEvent(new Event('pagehide')); });
    expect(commit).not.toHaveBeenCalled();
  });

  it('flushPendingDeletes commits every pending delete and is safe to call twice', async () => {
    const a = vi.fn().mockResolvedValue(undefined);
    const b = vi.fn().mockResolvedValue(undefined);
    store.requestDelete({ key: 'k4', label: 'A', commit: a });
    store.requestDelete({ key: 'k5', label: 'B', commit: b });
    await act(async () => { store.flushPendingDeletes(); });
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
    await act(async () => { store.flushPendingDeletes(); });
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
  });

  it('staying put still commits at the window lapse, exactly once', async () => {
    const commit = vi.fn().mockResolvedValue(undefined);
    store.requestDelete({ key: 'k6', label: 'Spec', commit });
    await act(async () => { await vi.advanceTimersByTimeAsync(store.DELETE_UNDO_WINDOW_MS); });
    expect(commit).toHaveBeenCalledTimes(1);
  });
});
