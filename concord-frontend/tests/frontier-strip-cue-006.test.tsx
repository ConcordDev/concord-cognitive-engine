/**
 * FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
 * read-only to the fixer; this file is offered as the ticket's gate
 * evidence, not as a suite edit).
 *
 * FIX-frontier-006 — at 390px the Frontier engine tab strip scrolls
 * sideways with no cue: seven of its ten engines sit off the right
 * edge invisibly. The strip-owner premise check: the strip is
 * hand-rolled in FrontierEngineShell (not NorthStarFrame's), so the
 * cure binds the fleet's edge fade (hooks/useEdgeFade, the
 * schema-009 / inference-007 form) to the nav.
 *
 * jsdom drops mask styles on a state-driven re-render (the bio-009
 * lesson), so the wiring is pinned through the hook's own decisions:
 * the spy wraps the REAL hook and records fadeRight per render —
 * with the nav's metrics stubbed to overflow, the decision must be
 * "fade", and scrolling to the end must lift it. On the pristine
 * component the hook is never called and no decision is recorded.
 * The mask the decision produces is pinned by
 * tests/bio-scroll-cue-009.test.tsx.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, fireEvent } from '@testing-library/react';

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

vi.mock('@/lib/api/client', () => ({ api: { get: vi.fn(), post: vi.fn() } }));

import { FrontierEngineTabs } from '@/components/frontier/FrontierEngineShell';
import type { FrontierEngineDef } from '@/lib/frontier-engines';

const engines = Array.from({ length: 10 }, (_, i) => ({
  id: `engine-${i}`,
  name: `Engine ${i}`,
  shortName: `Engine ${i}`,
  icon: () => null,
  built: true,
})) as unknown as FrontierEngineDef[];

describe('FIX-frontier-006 — engine tab strip carries the edge-fade cue', () => {
  it('fades the right edge while the strip overflows, and lifts the fade at the end of the scroll', () => {
    const { container } = render(
      <FrontierEngineTabs engines={engines} activeId="engine-0" onSelect={() => {}} />,
    );
    const nav = container.querySelector('nav');
    expect(nav).not.toBeNull();
    // Stub the geometry jsdom cannot lay out: 1248 of strip in a
    // 324 window (the live 390px measurement from the walk).
    Object.defineProperty(nav!, 'scrollWidth', { value: 1248, configurable: true });
    Object.defineProperty(nav!, 'clientWidth', { value: 324, configurable: true });
    Object.defineProperty(nav!, 'scrollLeft', { value: 0, writable: true, configurable: true });

    fireEvent.scroll(nav!);
    expect(fadeDecisions).toContain(true);

    fadeDecisions.length = 0;
    nav!.scrollLeft = 924; // 1248 - 324: the end of the strip
    fireEvent.scroll(nav!);
    expect(fadeDecisions.length).toBeGreaterThan(0);
    expect(fadeDecisions[fadeDecisions.length - 1]).toBe(false);
  });
});
