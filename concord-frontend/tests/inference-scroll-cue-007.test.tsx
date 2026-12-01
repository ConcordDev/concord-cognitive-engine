/**
 * FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
 * read-only to the fixer; this file is offered as the ticket's gate
 * evidence, not as a suite edit).
 *
 * FIX-inference-007 — the tab leg from B6's live walk (2026-11-29,
 * builder06): at 390×844 the inference view strip leaves the Rule
 * engine tab entirely off-viewport (x 548–676) with no visible scroll
 * cue. The fix binds the fleet's edge fade (hooks/useEdgeFade — the
 * NorthStarFrame form, extracted at FIX-bio-009) to the page's view
 * nav: the right edge fades while tabs sit off-screen and lifts at
 * the end of the scroll.
 *
 * jsdom drops mask styles on a state-driven re-render (the bio-009
 * lesson), so the mask itself is not readable off the nav here. The
 * wiring is therefore pinned through the hook's own decisions: the
 * spy below wraps the REAL hook and records fadeRight per render —
 * with the nav's metrics stubbed to the walk's overflow, a scroll on
 * the nav must drive the recorded decision to "fade", and scrolling
 * to the end must lift it. On the pristine page the hook is never
 * called and no decision is recorded. The mask the decision produces
 * is pinned by tests/bio-scroll-cue-009.test.tsx.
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

import InferenceLensPage from '@/app/lenses/inference/page';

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
vi.mock('@/components/inference/InferenceDeskPanel', () => ({ InferenceDeskPanel: () => <div>desk</div> }));
vi.mock('@/components/inference/RuleEnginePanel', () => ({ RuleEnginePanel: () => <div>rules</div> }));
vi.mock('@/components/inference/FrameworksPanel', () => ({ FrameworksPanel: () => <div>frameworks</div> }));

function setMetrics(el: HTMLElement, m: { scrollWidth: number; clientWidth: number; scrollLeft: number }) {
  for (const [k, v] of Object.entries(m)) {
    Object.defineProperty(el, k, { configurable: true, value: v });
  }
}

describe('FIX-inference-007 — the view strip carries the scroll cue', () => {
  it('all seven views render in the strip, Rule engine among them', () => {
    render(<InferenceLensPage />);
    const nav = screen.getByLabelText('Inference views');
    expect(nav.className).toContain('no-scrollbar');
    expect(nav.className).toContain('overflow-x-auto');
    for (const label of ['Facts', 'Query', 'Syllogism', 'Forward', 'Unify', 'Rule engine', 'Frameworks']) {
      expect(screen.getByRole('button', { name: new RegExp(label, 'i') })).toBeTruthy();
    }
  });

  it('the nav drives the edge-fade decision: fade while tabs sit off-screen, lifted at the end', () => {
    fadeDecisions.length = 0;
    render(<InferenceLensPage />);
    const nav = screen.getByLabelText('Inference views') as HTMLElement;
    // The hook is bound to this page (a decision stream exists) and,
    // with the walk's overflow stubbed onto the nav, scrolling the
    // nav turns the fade on.
    expect(fadeDecisions.length).toBeGreaterThan(0);
    setMetrics(nav, { scrollWidth: 676, clientWidth: 356, scrollLeft: 0 });
    fireEvent.scroll(nav);
    expect(fadeDecisions[fadeDecisions.length - 1]).toBe(true);
    // Scrolled to the end: nothing off-screen, the fade lifts.
    setMetrics(nav, { scrollWidth: 676, clientWidth: 356, scrollLeft: 320 });
    fireEvent.scroll(nav);
    expect(fadeDecisions[fadeDecisions.length - 1]).toBe(false);
  });
});
