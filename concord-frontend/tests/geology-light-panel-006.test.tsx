/**
 * FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
 * read-only to the fixer; this file is offered as the ticket's gate
 * evidence, not as a suite edit).
 *
 * FIX-geology-006 — in the Light theme the Field Observation Log panel
 * stayed near-black while the rest of the lens went light, its
 * heading rendered dark-on-dark. Root cause, verified against
 * app/globals.css: the platform's light theme is a cascade retrofit
 * that flips the zinc-* utilities across the neutral ramp
 * ([data-theme="light"] .bg-zinc-950 -> #fafafa, .text-zinc-100 ->
 * #18181b, ...). FieldLog's own zinc classes flip correctly — but the
 * geology page wrapped every view's panel in bg-[#111], an arbitrary
 * hex value no override rule can catch, so the wrapper stayed
 * rgb(17,17,17) while the flipped dark text landed on it.
 *
 * The cure of record is B7's (PR #2607, on main): the page's panel
 * wrappers sit on the flipping utilities (bg-zinc-950 /
 * border-zinc-800). jsdom does not run the globals.css cascade, so
 * the gate pins the wiring at the source: no arbitrary bg-[#111]
 * remains on the page, and the FieldLog wrapper carries the flipping
 * classes. On the pristine page the assertions fail.
 *
 * Re-alignment note (GB-1634): the field-block window spans 600 chars
 * because the cure of record annotates the block with a three-line
 * comment between the tab condition and the wrapper; the substance
 * asserted is unchanged.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const pageSource = fs.readFileSync(
  path.join(process.cwd(), 'app/lenses/geology/page.tsx'),
  'utf8',
);

describe('FIX-geology-006 — geology panel wrappers use theme-flipping surfaces', () => {
  it('no panel wrapper keeps the arbitrary bg-[#111] hex that the light-theme cascade cannot flip', () => {
    expect(pageSource).not.toContain('bg-[#111]');
  });

  it('the Field Observation Log wrapper carries the flipping zinc surface and border', () => {
    const fieldBlock = pageSource.match(/activeTab === 'field'[\s\S]{0,600}/)?.[0] ?? '';
    expect(fieldBlock).toContain('bg-zinc-950');
    expect(fieldBlock).toContain('border-zinc-800');
    expect(fieldBlock).toContain('<FieldLog />');
  });

  it('every view wrapper on the page uses the flipping surface (no dark panel left behind in any view)', () => {
    const wrappers = pageSource.match(/rounded-2xl border [^"]*p-4/g) ?? [];
    expect(wrappers.length).toBeGreaterThanOrEqual(13);
    for (const w of wrappers) {
      expect(w).toContain('bg-zinc-950');
    }
  });
});
