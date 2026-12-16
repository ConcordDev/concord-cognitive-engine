/**
 * FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
 * read-only to the fixer; this file is offered as the ticket's gate
 * evidence, not as a suite edit).
 *
 * FIX-forecast-003 leg (c) — the lens's own fixed "Refresh forecast"
 * FAB (bottom-8 right-8, ~188px wide at 390px) overlaid the Faction
 * Strategy rows: reproduced live on build 8e6a3849ce as builder06 at
 * 390x844 — the verdant_veil_remnant row's status and the
 * frontier_couriers_guild row sat inside the FAB's rect at the
 * section's natural reading position. The FAB is the forecast page's
 * own element (app/lenses/forecast/page.tsx), not shared shell. Cure:
 * below the sm breakpoint the button renders in flow at the end of
 * the page content (full width, nothing overlays anything); at sm and
 * up it keeps the fixed pill exactly as before. On pristine main the
 * button is fixed at every width, and the gate fails.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const src = fs.readFileSync(
  path.join(process.cwd(), 'app/lenses/forecast/page.tsx'),
  'utf8',
);

const fabBlock = src.match(/<button[\s\S]{0,600}?Refresh forecast[\s\S]{0,80}?<\/button>/)?.[0] ?? '';
const fabClass = fabBlock.match(/className="([^"]+)"/)?.[1] ?? '';

describe('FIX-forecast-003 leg (c) — the Refresh FAB cannot overlay content on phones', () => {
  it('the compose button exists and still wires composeFresh with its label', () => {
    expect(fabBlock).toContain('onClick={composeFresh}');
    expect(fabBlock).toContain('Refresh forecast');
  });

  it('the button is not fixed below the sm breakpoint (in-flow, full width)', () => {
    expect(fabClass).toContain('w-full');
    expect(fabClass).not.toMatch(/(^|\s)fixed(\s|$)/);
    expect(fabClass).not.toContain('bottom-8 right-8 z-30 inline-flex');
  });

  it('the desktop fixed pill is preserved at sm and up', () => {
    expect(fabClass).toContain('sm:fixed');
    expect(fabClass).toContain('sm:bottom-8');
    expect(fabClass).toContain('sm:right-8');
    expect(fabClass).toContain('sm:w-auto');
  });
});
