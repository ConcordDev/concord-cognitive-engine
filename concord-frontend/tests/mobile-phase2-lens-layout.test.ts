// Mobile phase 2: pins the lens-local responsive shapes (390px) so they cannot silently regress.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('mobile phase 2 lens layout', () => {
  // 'forum' left these checks: /lenses/forum now redirects to the Social lens.
  it.each(['wallet'])('%s page does not pin 32px side padding on phones', (l) => {
    const src = read(`app/lenses/${l}/page.tsx`);
    expect(src).not.toMatch(/(^|[\s"'`])px-8(?=[\s"'`])/m);
    expect(src).toMatch(/px-4[^"']*sm:px-6 lg:px-8/);
  });

  // Lab is The Bench now: its layout lives in components/lab, not in page classes.
  it('lab keeps slim side padding on phones and wraps its top strip instead of squeezing it', () => {
    const css = read('components/lab/bench.module.css');
    const sides = [...css.matchAll(/^ *\.(?:room|strip|keys) \{[^}]*?padding: \S+ (\d+)px/gm)].map((m) => Number(m[1]));
    expect(sides.length).toBeGreaterThanOrEqual(3);
    for (const px of sides) expect(px).toBeLessThanOrEqual(18);
    expect(css).toMatch(/^\.strip \{[^}]*flex-wrap: wrap/m);
    expect(read('app/lenses/lab/page.tsx')).not.toMatch(/(^|[\s"'`])px-8(?=[\s"'`])/m);
  });

  it('logistics form/filter grids collapse to 2 columns on phones and keep their desktop width at lg', () => {
    for (const f of ['LoadBoardPanel', 'PickupsPanel', 'RateQuoter', 'ShipmentsPanel', 'CarriersPanel', 'FleetVehiclesPanel', 'DockAppointmentsPanel']) {
      const src = read(`components/logistics/${f}.tsx`);
      expect(src, f).toMatch(/grid-cols-2 sm:grid-cols-3 lg:grid-cols-[56]/);
      // a base col-span >= 3 inside a 2-col grid spawns implicit columns
      expect(src, f).not.toMatch(/(^|[\s"'`])col-span-[3-6](?=[\s"'`])/m);
    }
  });
});
