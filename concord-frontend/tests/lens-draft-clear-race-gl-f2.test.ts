// Pin for GL-F2 (Pair 3, Review 5 pair finding): the goals create
// form prefilled a deleted goal's draft. Mechanism: a debounced
// draft save still in flight when the form submitted (clear()) won
// the race — it landed AFTER clear's delete and resurrected the
// draft in the store, so the next form open hydrated it. useLensDraft
// now epochs clears: a save that notices a clear landed during its
// write deletes what it just wrote. This pin holds the save open,
// clears mid-flight, then lets the save land and asserts the undoing
// delete was issued and no local mirror survives.
//
// Run: ./node_modules/.bin/vitest run tests/lens-draft-clear-race-gl-f2.test.ts

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

type SaveGate = { resolve: (v: { ok: boolean; savedAt: number }) => void };
let saveGate: SaveGate | null = null;
const calls: { action: string }[] = [];
const lensRun = vi.fn(async (_domain: string, action: string) => {
  calls.push({ action });
  if (action === 'load') return { data: { ok: true, result: { ok: true, draft: null } } };
  if (action === 'save') {
    return await new Promise((res) => { saveGate = { resolve: (v) => res({ data: { ok: true, result: v } }) }; });
  }
  if (action === 'delete') return { data: { ok: true, result: { ok: true } } };
  return { data: { ok: true, result: {} } };
});
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...(a as [string, string])) }));

import { useLensDraft } from '@/hooks/useLensDraft';

const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => { calls.length = 0; saveGate = null; window.localStorage.clear(); lensRun.mockClear(); });

describe('GL-F2 — clear() wins against an in-flight save', () => {
  it('a save landing after clear is undone by a second delete', async () => {
    const { result } = renderHook(() =>
      useLensDraft<string>('goals', 'newDescription', { initial: '', debounceMs: 5 }),
    );
    await act(async () => { await tick(30); }); // hydrate (load → null)
    act(() => { result.current.setValue('deleted goal draft'); });
    await act(async () => { await tick(30); }); // debounce fires; save now in flight
    expect(saveGate).not.toBeNull();
    await act(async () => { await result.current.clear(); }); // submit-time clear
    const deletesAfterClear = calls.filter((c) => c.action === 'delete').length;
    expect(deletesAfterClear).toBe(1);
    // The in-flight save finally lands — after the delete.
    await act(async () => { saveGate!.resolve({ ok: true, savedAt: 123 }); await tick(30); });
    // Patched: the save notices the clear epoch moved and deletes its
    // own write. Pristine: no second delete — the draft stands.
    expect(calls.filter((c) => c.action === 'delete').length).toBe(2);
    expect(window.localStorage.getItem('concord:draft:goals:newDescription')).toBeNull();
  });
});
