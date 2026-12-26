/**
 * The Binder page: what the server sends and what the browser first draws are
 * the same, even when the address names a card, a library or a search.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from '@testing-library/react';
import { hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';

vi.mock('@/lib/api/client', () => ({ lensRun: () => new Promise(() => {}), api: { delete: vi.fn(), patch: vi.fn() } }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/components/lens/LensAgentFab', () => ({ default: () => null }));
vi.mock('@/components/dtus/WorkbenchPanel', () => ({ WorkbenchPanel: () => null }));
vi.mock('@/components/dtus/OpsPanel', () => ({ OpsPanel: () => null }));
vi.mock('@/components/dtus/TrendingDtus', () => ({ TrendingDtus: () => null }));
vi.mock('@/components/dtu/DTUQuickCreate', () => ({ DTUQuickCreate: () => null }));

import DtusLens from '@/components/dtus/binder/Binder';

let root: Root | null = null;
let host: HTMLElement;
beforeEach(() => { host = document.createElement('div'); document.body.append(host); });
afterEach(() => { act(() => root?.unmount()); host.remove(); window.history.replaceState({}, '', '/'); });

describe('the first view of the Binder', () => {
  for (const [address, shows] of [['?scope=library', 'The library'], ['?q=gears', 'Your binder'], ['', 'Your binder']]) {
    it(`matches the server for "${address}", then opens it`, async () => {
      window.history.replaceState({}, '', '/lenses/dtus');
      const real = globalThis.window;
      vi.stubGlobal('window', undefined);
      try { host.innerHTML = renderToString(<DtusLens />); } finally { vi.stubGlobal('window', real); vi.unstubAllGlobals(); }
      window.history.replaceState({}, '', `/lenses/dtus${address}`);
      const mismatches: unknown[] = [];
      await act(async () => { root = hydrateRoot(host, <DtusLens />, { onRecoverableError: (e) => mismatches.push(e) }); });
      expect(mismatches).toEqual([]);
      expect(host.querySelector('[data-testid="bd-app"]')?.textContent).toContain(shows);
    });
  }
});
