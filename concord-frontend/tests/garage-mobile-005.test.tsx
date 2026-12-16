/**
 * FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
 * read-only to the fixer; this file is offered as the ticket's gate
 * evidence, not as a suite edit).
 *
 * FIX-garage-005 — B6's live walk at 390×844 (2026-11-29, builder06;
 * evidence-garage.json + shot 191-garage-mobile.png) found three legs:
 *
 * (1) COUNTERS — the six stat tiles compressed beside the World
 *     selector: the StatTileGrid carried flex-1 (basis-0), so it never
 *     wrapped onto its own line and every label truncated to a
 *     two-letter stub (label boxes measured cw 22 against sw 28–68:
 *     "TO…", "CA…", "FA…"). The fix gives the grid basis-full below
 *     sm, so the tiles take a full-width line (2 columns, labels
 *     whole); from sm up the row shares as before. Pinned here as the
 *     class wiring on the rendered grid.
 *
 * (2) TABLE — the fleet table (455px natural width) scrolls inside
 *     DataTable's overflow-auto container with no cue, so Position
 *     read as clipped off the card. The fix binds the fleet's scroll
 *     cue (hooks/useEdgeFade) to DataTable's scroller — a shared-layer
 *     cure for every lens's wide tables. jsdom drops mask styles on
 *     re-render (the bio-009 lesson), so the wiring is pinned through
 *     the hook's own decisions via a call-through spy on the REAL
 *     hook, with the scroller's metrics stubbed to the walk's
 *     overflow (455 in 356): a scroll must drive the decision to
 *     "fade", and scrolling to the end must lift it. On the pristine
 *     DataTable the hook is never called.
 *
 * (3) DEPOT — the spawn form's inner row was flex without wrap, so
 *     its ~690px of fixed-width fields ran the Name input off the
 *     phone's right edge (visible in the walk's screenshot). The fix
 *     adds flex-wrap; pinned as the class wiring on the rendered row.
 *
 * The ticket's FAB leg is NOT pinned here: "Add to fleet" is
 * NorthStarFrame's own CTA (frame chrome over a pb-36 container) —
 * premise-corrected to the shell/frame item in B6's dossier NOTE,
 * the events-010 form.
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

import { DataTable } from '@/components/ui/DataTable';
import GarageLensPage from '@/app/lenses/garage/page';

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ isAuthenticated: true, isLoading: false }) }));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/hooks/useMacroDispatchFeedback', () => ({
  useMacroDispatchFeedback: () => ({ status: 'idle', result: null, error: null, ms: null, dispatch: vi.fn(async () => null) }),
}));
vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async () => ({ data: { ok: true, result: { vehicles: [] } } })),
}));
vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/components/lens/NorthStarFrame', () => ({
  NorthStarFrame: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/components/lens/DepthBadge', () => ({ DepthBadge: () => null }));

function setMetrics(el: HTMLElement, m: { scrollWidth: number; clientWidth: number; scrollLeft: number }) {
  Object.defineProperty(el, 'scrollWidth', { configurable: true, value: m.scrollWidth });
  Object.defineProperty(el, 'clientWidth', { configurable: true, value: m.clientWidth });
  Object.defineProperty(el, 'scrollLeft', { configurable: true, value: m.scrollLeft });
}

describe('FIX-garage-005 table leg — DataTable scroller carries the edge fade', () => {
  it('fades while columns sit off-screen right and lifts at the end of the scroll', () => {
    fadeDecisions.length = 0;
    render(
      <DataTable
        columns={[
          { id: 'name', header: 'Name', accessor: (v: { name: string }) => v.name },
          { id: 'position', header: 'Position', accessor: (v: { name: string }) => v.name },
        ]}
        rows={[{ name: 'Old Reliable' }]}
        getRowId={(v: { name: string }) => v.name}
        caption="World fleet in concordia-hub"
      />,
    );
    const grid = screen.getByRole('grid');
    setMetrics(grid, { scrollWidth: 455, clientWidth: 356, scrollLeft: 0 });
    fireEvent.scroll(grid);
    expect(fadeDecisions).toContain(true);
    setMetrics(grid, { scrollWidth: 455, clientWidth: 356, scrollLeft: 99 });
    fireEvent.scroll(grid);
    expect(fadeDecisions[fadeDecisions.length - 1]).toBe(false);
  });
});

describe('FIX-garage-005 counter + depot legs — the garage page wiring', () => {
  it('the stat grid takes its own full-width line below sm (basis-full), sharing from sm up', () => {
    const { container } = render(<GarageLensPage />);
    const grid = container.querySelector('[role="list"]');
    expect(grid).toBeTruthy();
    expect(grid!.className).toContain('basis-full');
    expect(grid!.className).toContain('sm:basis-auto');
    // and the six counters render with their full labels in the grid
    for (const label of ['Total', 'Carts', 'Boats', 'Canal taxis', 'Seats', 'Fare-bearing']) {
      expect(grid!.textContent).toContain(label);
    }
  });

  it('the spawn depot row wraps its fixed-width fields at phone width', () => {
    render(<GarageLensPage />);
    const kind = document.getElementById('garage-spawn-kind');
    expect(kind).toBeTruthy();
    const row = kind!.closest('.flex');
    expect(row).toBeTruthy();
    expect(row!.className).toContain('flex-wrap');
  });
});
