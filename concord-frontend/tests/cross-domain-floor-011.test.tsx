/**
 * FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
 * read-only to the fixer; this file is offered as the ticket's gate
 * evidence, not as a suite edit).
 *
 * FIX-suffering-011 — "Cross-domain connections are mostly
 * unrelated". The shared CrossDomainConnections panel (mounted on
 * every lens) already carried a positive-only floor from
 * FIX-privacy-011, but the semantic endpoint's scores compress
 * into a narrow band: sampled live 2026-11-30, unrelated
 * feed/paper cluster noise tops out at 0.383 while genuine
 * matches score 0.417–0.447. The suffering panel's top
 * "connections" were ML-paper clusters at 38/33/31%. The floor is
 * now the measured MIN_CONNECTION_SIMILARITY (0.40) on BOTH the
 * semantic path and the graph fallback, so the fallback cannot
 * refill the panel with what the floor removed. The fixtures
 * below are the walk's actual items and scores. On the pristine
 * panel the noise titles render and this test fails.
 */
import React from 'react';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, render as rtlRender } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const search = vi.hoisted(() => vi.fn());
const force = vi.hoisted(() => vi.fn());
const lensRunMock = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/lenses/suffering', useSearchParams: () => new URLSearchParams() }));
vi.mock('@/lib/api/client', () => ({
  lensRun: (...a: unknown[]) => lensRunMock(...a),
  api: { get: vi.fn(async () => ({ data: {} })), post: vi.fn(async () => ({ data: {} })) },
  apiHelpers: { semanticSearch: { search: (...a: unknown[]) => search(...a) }, graph: { force: (...a: unknown[]) => force(...a) } },
}));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('framer-motion', () => ({
  useReducedMotion: () => false,
  MotionConfig: ({ children }: { children?: React.ReactNode }) => children,
  motion: new Proxy({}, { get: (_t, tag: string) => ({ children, ...rest }: Record<string, unknown>) => React.createElement(tag, Object.fromEntries(Object.entries(rest).filter(([k]) => !['initial', 'animate', 'exit', 'transition', 'whileHover', 'whileTap', 'layout'].includes(k))), children as React.ReactNode) }),
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

import CrossDomainConnections from '@/components/common/CrossDomainConnections';
import { openLensTool } from '@/lib/lens-dock';

const render = (ui: React.ReactElement) => rtlRender(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
const settle = (ms = 30) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
afterEach(() => cleanup());
beforeEach(() => {
  [search, force, lensRunMock].forEach((f) => f.mockReset());
  lensRunMock.mockResolvedValue({ data: { ok: true, result: { nodes: [] } } });
  force.mockResolvedValue({ data: { nodes: [], links: [] } });
});

describe('FIX-suffering-011 — the measured relevance floor', () => {
  it('semantic path: sub-floor cluster noise is not presented; a genuine match is', async () => {
    search.mockResolvedValue({ data: { ok: true, results: [
      { id: 'n1', title: 'HYPER — Causally Fair Generation with Large Language Models', tags: ['feed'], score: 0.383 },
      { id: 'n2', title: 'MEGA — Localization Lens for Improving Medical Vision', tags: ['feed'], score: 0.308 },
      { id: 'g1', title: 'Endometriosis trial gives hope to millions of women in pain', tags: ['paper'], score: 0.444 },
    ] } });
    render(<CrossDomainConnections domain="suffering" domainLabel="Suffering" />);
    await act(async () => { openLensTool('connections'); });
    await settle();
    const text = document.body.textContent || '';
    expect(text).toMatch(/Endometriosis trial gives hope/);
    expect(text).not.toMatch(/Causally Fair Generation/);
    expect(text).not.toMatch(/Localization Lens for Improving Medical Vision/);
    expect(force).not.toHaveBeenCalled();
  });

  it('graph fallback carries the same floor', async () => {
    search.mockResolvedValue({ data: { ok: true, results: [] } });
    force.mockResolvedValue({ data: { nodes: [
      { id: 'gn', title: 'Weak graph neighbour', domain: 'feed', score: 0.3 },
      { id: 'gg', title: 'Strong graph neighbour', domain: 'paper', score: 0.5 },
    ], links: [] } });
    render(<CrossDomainConnections domain="suffering" domainLabel="Suffering" />);
    await act(async () => { openLensTool('connections'); });
    await settle();
    const text = document.body.textContent || '';
    expect(text).toMatch(/Strong graph neighbour/);
    expect(text).not.toMatch(/Weak graph neighbour/);
  });

  it('when nothing clears the floor the panel shows its empty state, not noise', async () => {
    search.mockResolvedValue({ data: { ok: true, results: [
      { id: 'n1', title: 'HYPER — Causally Fair Generation with Large Language Models', tags: ['feed'], score: 0.383 },
    ] } });
    force.mockResolvedValue({ data: { nodes: [
      { id: 'gn', title: 'Weak graph neighbour', domain: 'feed', score: 0.31 },
    ], links: [] } });
    render(<CrossDomainConnections domain="suffering" domainLabel="Suffering" />);
    await act(async () => { openLensTool('connections'); });
    await settle();
    const text = document.body.textContent || '';
    expect(text).toMatch(/No cross-domain connections yet/);
    expect(text).not.toMatch(/Causally Fair Generation/);
    expect(text).not.toMatch(/Weak graph neighbour/);
  });
});
