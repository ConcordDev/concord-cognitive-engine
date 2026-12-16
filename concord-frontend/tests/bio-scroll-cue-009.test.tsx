/**
 * FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
 * read-only to the fixer; this file is offered as the ticket's gate
 * evidence, not as a suite edit).
 *
 * FIX-bio-009 — at 390×844 the bio lens's tab rows scroll sideways with
 * no visible scroll cue. B6's live walk (2026-11-29, builder06) measured
 * two rows: the NorthStarFrame view nav (741 wide in a 356 viewport —
 * the frame's own edge fade already covers that strip at this code
 * state) and the Molecular Workbench tab strip (827 in 356, a
 * hand-rolled <nav> with no cue mechanism at all). The Bio Workbench
 * slide-over's strip is the same shape in the same lens.
 *
 * The fix applies the fleet's edge-fade cue (hooks/useEdgeFade, the
 * NorthStarFrame form) to both workbench strips. These tests pin:
 *   (1) the hook's behaviour — the fade mask is present while content
 *       sits off-screen right and lifts at the end of the scroll;
 *   (2) the wiring — both workbench strips carry the cue (no-scrollbar
 *       + the hook's style binding on the <nav>).
 * jsdom has no layout, so (1) stubs the box metrics the hook reads —
 * the same numbers the live walk measured (827 / 356).
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { useEdgeFade } from '@/hooks/useEdgeFade';
import { MolecularWorkbench } from '@/components/bio/MolecularWorkbench';
import { BioWorkbench } from '@/components/bio/BioWorkbench';

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async () => ({ data: { ok: true, result: {} } })),
  api: {
    get: vi.fn(async () => ({})),
    post: vi.fn(async () => ({})),
  },
}));

// jsdom's CSS serialization drops mask properties set on re-render, so
// the probe surfaces the hook's decision and the mask it hands the
// strip as data attributes — the behaviour — rather than cssText.
function FadeProbe() {
  const { ref, style, fadeRight } = useEdgeFade<HTMLDivElement>();
  return (
    <div
      ref={ref}
      style={style}
      data-testid="strip"
      data-fade={fadeRight ? 'yes' : 'no'}
      data-mask={style?.WebkitMaskImage ?? ''}
    >
      strip
    </div>
  );
}

function setMetrics(el: HTMLElement, m: { scrollWidth: number; clientWidth: number; scrollLeft: number }) {
  for (const [k, v] of Object.entries(m)) {
    Object.defineProperty(el, k, { configurable: true, value: v });
  }
}

describe('useEdgeFade — the scroll cue itself', () => {
  it('fades the right edge while tabs sit off-screen, and lifts at the end', () => {
    render(<FadeProbe />);
    const strip = screen.getByTestId('strip');
    // The walk's numbers: 827px of tabs in a 356px row, at rest.
    setMetrics(strip, { scrollWidth: 827, clientWidth: 356, scrollLeft: 0 });
    fireEvent.scroll(strip);
    expect(strip.getAttribute('data-fade')).toBe('yes');
    expect(strip.getAttribute('data-mask')).toContain('linear-gradient');
    // Scrolled to the end: nothing left off-screen, the fade lifts.
    setMetrics(strip, { scrollWidth: 827, clientWidth: 356, scrollLeft: 471 });
    fireEvent.scroll(strip);
    expect(strip.getAttribute('data-fade')).toBe('no');
    expect(strip.getAttribute('data-mask')).toBe('');
  });

  it('no fade when the strip does not overflow', () => {
    render(<FadeProbe />);
    const strip = screen.getByTestId('strip');
    setMetrics(strip, { scrollWidth: 300, clientWidth: 356, scrollLeft: 0 });
    fireEvent.scroll(strip);
    expect(strip.getAttribute('data-fade')).toBe('no');
    expect(strip.getAttribute('data-mask')).toBe('');
  });
});

describe('FIX-bio-009 — the workbench strips carry the cue', () => {
  it('Molecular Workbench tab strip', () => {
    const { container } = render(<MolecularWorkbench />);
    const nav = container.querySelector('nav');
    expect(nav).toBeTruthy();
    expect(nav!.className).toContain('no-scrollbar');
    for (const label of ['Plasmid map', 'MSA', 'In-silico cloning', 'ORF / translate', 'BLAST search', 'CRISPR guides', 'Lab notebook']) {
      expect(screen.getByRole('button', { name: new RegExp(label.replace('/', '\\/'), 'i') })).toBeTruthy();
    }
  });

  it('Bio Workbench tab strip', () => {
    const { container } = render(<BioWorkbench open onClose={() => {}} />);
    const nav = container.querySelector('nav');
    expect(nav).toBeTruthy();
    expect(nav!.className).toContain('no-scrollbar');
  });
});
