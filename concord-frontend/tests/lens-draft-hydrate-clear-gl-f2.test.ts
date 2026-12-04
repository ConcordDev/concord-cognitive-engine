// Pin for GL-F2's description half (Pair 3 post-deploy re-walk):
// the Steps prefill no longer appears after a delete, but the
// Description field still prefilled with the deleted goal's text
// (marked saved). Mechanism: on form reopen, the mount hydrate
// and the resetToken clear race — the hydrate's load can return
// the pre-clear draft after clear() has already emptied the
// field, and the hydrate then plants the dead draft back over
// the cleared field. The save-race cure (clear epoch on saves)
// did not cover the hydrate path. Hydrate now captures the clear
// epoch at start and discards its draft if a clear landed while
// the load was in flight. This pin holds the load open, clears
// mid-flight, then lets the load land with a draft and asserts
// the field stays cleared.
//
// Run: ./node_modules/.bin/vitest run tests/lens-draft-hydrate-clear-gl-f2.test.ts

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

type LoadGate = { resolve: (v: unknown) => void };
let loadGate: LoadGate | null = null;
const calls: { action: string }[] = [];
const lensRun = vi.fn(async (_domain: string, action: string) => {
  calls.push({ action });
  if (action === 'load') {
    return await new Promise((res) => { loadGate = { resolve: (v) => res({ data: { ok: true, result: v } }) }; });
  }
  if (action === 'delete') return { data: { ok: true, result: { ok: true } } };
  return { data: { ok: true, result: {} } };
});
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...(a as [string, string])) }));

import { useLensDraft } from '@/hooks/useLensDraft';

const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => { calls.length = 0; loadGate = null; window.localStorage.clear(); lensRun.mockClear(); });

describe('GL-F2 — a clear() during hydrate wins over the loaded draft', () => {
  it('a load landing after clear does not replant the draft', async () => {
    const { result } = renderHook(() =>
      useLensDraft<string>('goals', 'newDescription', { initial: '', debounceMs: 5 }),
    );
    await act(async () => { await tick(30); }); // hydrate load now in flight
    expect(loadGate).not.toBeNull();
    await act(async () => { await result.current.clear(); }); // reset-token clear
    expect(result.current.value).toBe('');
    // The pre-clear load finally lands, carrying the dead draft.
    await act(async () => {
      loadGate!.resolve({ ok: true, draft: { payload: 'deleted goal draft', updatedAt: 123 } });
      await tick(30);
    });
    expect(result.current.value).toBe('');
    expect(result.current.status).not.toBe('saved');
  });

  it('guard: without a clear, the loaded draft still hydrates', async () => {
    const { result } = renderHook(() =>
      useLensDraft<string>('goals', 'newDescription', { initial: '', debounceMs: 5 }),
    );
    await act(async () => { await tick(30); });
    expect(loadGate).not.toBeNull();
    await act(async () => {
      loadGate!.resolve({ ok: true, draft: { payload: 'kept draft', updatedAt: 123 } });
      await tick(30);
    });
    expect(result.current.value).toBe('kept draft');
  });
});
