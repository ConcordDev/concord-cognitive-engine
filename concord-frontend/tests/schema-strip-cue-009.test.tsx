/**
 * FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
 * read-only to the fixer; this file is offered as the ticket's gate
 * evidence, not as a suite edit).
 *
 * FIX-schema-009 — "Mobile 390 tab strip cut off; Visual Edit…
 * clipped; sideways scroll with no cue". The strip-owner premise
 * check: this strip is the schema page's OWN hand-rolled nav (not
 * NorthStarFrame's), so unlike the frame strips it had no fade.
 * The fix binds the fleet's edge fade (hooks/useEdgeFade, the
 * inference-007 form) to the nav.
 *
 * jsdom drops mask styles on a state-driven re-render (the
 * bio-009 lesson), so the wiring is pinned through the hook's own
 * decisions: the spy wraps the REAL hook and records fadeRight per
 * render — with the nav's metrics stubbed to overflow, a scroll
 * must drive the decision to "fade", and scrolling to the end
 * must lift it. On the pristine page the hook is never called and
 * no decision is recorded. The mask the decision produces is
 * pinned by tests/bio-scroll-cue-009.test.tsx.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const fadeDecisions = vi.hoisted(() => [] as boolean[]);
vi.mock('@/hooks/useEdgeFade', async (importOriginal) => {
  const orig = await importOriginal<typeof import('@/hooks/useEdgeFade')>();
  return {
    ...orig,
    useEdgeFade: <T extends HTMLElement = HTMLElement>() => {
      const r = orig.useEdgeFade<T>();
      fadeDecisions.push(r.fadeRight);
      return r;
    },
  };
});

vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/hooks/useLensIdentity', () => ({ useLensIdentity: () => {} }));
vi.mock('@/hooks/useRealtimeLens', () => ({
  useRealtimeLens: () => ({ latestData: null, alerts: [], insights: [], isLive: false, lastUpdated: null }),
}));
vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/components/lens/CrossLensRecentsPanel', () => ({ CrossLensRecentsPanel: () => null }));
vi.mock('@/components/lens/DepthBadge', () => ({ DepthBadge: () => null }));
vi.mock('@/components/lens/LiveIndicator', () => ({ LiveIndicator: () => null }));
vi.mock('@/components/lens/DTUExportButton', () => ({ DTUExportButton: () => null }));
vi.mock('@/components/lens/RealtimeDataPanel', () => ({ RealtimeDataPanel: () => null }));
vi.mock('@/components/schema/SchemaRepos', () => ({ SchemaRepos: () => null }));
vi.mock('@/components/schema/SchemaWorkbench', () => ({
  SchemaWorkbench: () => null,
  SCHEMA_TOOL_TABS: [
    { id: 'registry', label: 'Registry', icon: () => null },
    { id: 'editor', label: 'Visual Editor', icon: () => null },
  ],
}));

import SchemaLensPage from '@/app/lenses/schema/page';

function setMetrics(el: HTMLElement, m: { scrollWidth: number; clientWidth: number; scrollLeft: number }) {
  for (const [k, v] of Object.entries(m)) {
    Object.defineProperty(el, k, { configurable: true, value: v });
  }
}

describe('FIX-schema-009 — the schema tools strip carries the scroll cue', () => {
  it('the nav drives the edge-fade decision: fade while tabs sit off-screen, lifted at the end', () => {
    fadeDecisions.length = 0;
    render(<SchemaLensPage />);
    const nav = screen.getByLabelText('Schema tools') as HTMLElement;
    setMetrics(nav, { scrollWidth: 900, clientWidth: 356, scrollLeft: 0 });
    fireEvent.scroll(nav);
    expect(fadeDecisions.length).toBeGreaterThan(0);
    expect(fadeDecisions[fadeDecisions.length - 1]).toBe(true);
    setMetrics(nav, { scrollWidth: 900, clientWidth: 356, scrollLeft: 544 });
    fireEvent.scroll(nav);
    expect(fadeDecisions[fadeDecisions.length - 1]).toBe(false);
  });
});
