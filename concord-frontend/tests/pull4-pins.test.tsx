// Pins for the pull-4 fixes (B7, CB-1451). Run from concord-frontend/ with vitest.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// FIX-geology-006 — the Geology page wrapped every panel in a hard-coded
// arbitrary dark hex (bg-[#111]) with a white/10 border. The lattice theme
// system remaps token colours in light theme (text-zinc-100 computes to a
// dark zinc there), but an arbitrary hex does not remap — so in light theme
// the panels stayed dark while their text went dark: the Field Observation
// Log heading measured 1.07:1 against the panel, its tab labels 2.44:1.
// The cure is at the class level (the remap itself is CSS-variable driven
// and cannot be evaluated in jsdom), so this pin is source-level: the page
// must carry the theme-token surface (border-zinc-800 / bg-zinc-950 — the
// same tokens the lens's own FieldLog controls already use, which compute
// to near-black in dark theme and near-white in light theme) and no
// arbitrary dark hex may remain.
describe('FIX-geology-006 geology page panels follow the theme tokens', () => {
  const src = readFileSync(resolve(__dirname, '../app/lenses/geology/page.tsx'), 'utf8');
  it('contains no hard-coded arbitrary dark panel background', () => {
    expect(src.includes('bg-[#111]')).toBe(false);
  });
  it('every panel wrapper uses the token surface', () => {
    const panels = src.match(/rounded-2xl border border-zinc-800 bg-zinc-950 p-4/g) ?? [];
    expect(panels.length).toBe(13);
  });
});
