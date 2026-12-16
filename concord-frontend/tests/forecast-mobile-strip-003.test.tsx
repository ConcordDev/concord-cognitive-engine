/**
 * FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
 * read-only to the fixer; this file is offered as the ticket's gate
 * evidence, not as a suite edit).
 *
 * FIX-forecast-003 — at 390px the forecast lens broke twice from one
 * root: the header row (heading + a shrink-0 world-id group) never
 * wrapped, so the input pill struck through the heading AND the
 * unwrapped row widened the whole content column past the viewport —
 * which in turn resolved the views nav's max-w-full against the
 * widened column, so the strip laid out at full content width with
 * nothing to scroll and Per-district / Consistency / Archive /
 * Alerts rendered off-canvas, unreachable.
 *
 * The cure: the header row wraps (the world-id group drops below the
 * heading at phone width, restoring the true column width); the
 * hand-rolled views nav binds the shared useEdgeFade cue and its tab
 * buttons carry shrink-0 so the strip's overflow is genuine and
 * scrollable.
 *
 * The forecast page's gates are source-pin tests by precedent
 * (tests/forecast-world-id-error.test.tsx — the page's shell and
 * panels are not rendered in jsdom). On the pristine page the three
 * cure assertions fail.
 */
import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const s = fs.readFileSync(path.join(process.cwd(), 'app/lenses/forecast/page.tsx'), 'utf8');

describe('FIX-forecast-003 — forecast header and views strip at phone width', () => {
  it('the header row wraps so the world-id group cannot strike through the heading', () => {
    expect(s).toContain('flex flex-wrap items-start justify-between gap-4');
  });

  it('the views nav binds the shared edge-fade cue', () => {
    expect(s).toContain("import { useEdgeFade } from '@/hooks/useEdgeFade';");
    expect(s).toContain('const { ref: viewsNavRef, style: viewsNavStyle } = useEdgeFade<HTMLElement>();');
    expect(s).toContain('ref={viewsNavRef} style={viewsNavStyle}');
  });

  it('the tab buttons cannot shrink, so the strip overflows and scrolls for real', () => {
    expect(s).toContain('inline-flex shrink-0 items-center gap-2 whitespace-nowrap');
  });

  it('the nav keeps its scroll container (regression pin, true on both forms)', () => {
    const nav = s.match(/<nav[^>]*aria-label="Forecast views"/)?.[0] ?? '';
    expect(nav).toContain('overflow-x-auto');
    expect(nav).toContain('max-w-full');
  });
});
