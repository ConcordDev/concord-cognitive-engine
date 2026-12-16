// Pins for the pull-10 fixes (B7, CB-1451). Run from concord-frontend/ with vitest.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// FIX-ml-009 — at 390px the ML lens's view-tab buttons measured 33px
// tall (px-4 py-1.5 text-[14px]), under the fleet's 40px mobile tap
// floor (Ramaj's mobile guidance ruling, 2026-10-31: tap targets
// ≥40px). The cure is a min-height on the tab button class itself —
// the rendered height is a layout outcome jsdom cannot evaluate, so
// this pin is source-level, the same shape as the pull-4 pin: the ML
// views nav's buttons must carry min-h-11 (44px) and the strip must
// stay horizontally scrollable so every tab remains reachable.
describe('FIX-ml-009 ML view tabs meet the mobile tap floor', () => {
  const src = readFileSync(resolve(__dirname, '../app/lenses/ml/page.tsx'), 'utf8');
  it('the view-tab buttons carry min-h-11', () => {
    expect(src.includes("inline-flex min-h-11 items-center gap-2 whitespace-nowrap rounded-full px-4 py-1.5 text-[14px]")).toBe(true);
  });
  it('the views strip stays overflow-x-auto', () => {
    expect(src.includes('aria-label="ML views"')).toBe(true);
    expect(src.includes('overflow-x-auto rounded-full border border-white/10 bg-white/[0.03] p-1')).toBe(true);
  });
});
