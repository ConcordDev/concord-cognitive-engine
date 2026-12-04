// Pair-4 Creatures F1 pin — the tier sentence (DepthBadge) reaches Creatures.
//
// Review 4 found no tier sentence on Creatures in any layer: the layout
// renders a DepthBadge for every lens from the manifest's dataTier, and
// creatures' manifest entry carried none (the 2026-11-08 declaration flip
// missed this lens), so the badge rendered nothing. This pin reads the two
// source files of record: the manifest entry must declare the tier, and
// useDepthBadge must carry the creatures override whose caption honestly
// names the live-world source (the generic REAL_LIVE caption would claim
// an external feed).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const manifest = readFileSync('lib/lenses/manifest.ts', 'utf8');
const hook = readFileSync('hooks/useDepthBadge.ts', 'utf8');

describe('creatures tier declaration (Pair-4 F1)', () => {
  it('the creatures manifest entry declares dataTier REAL_LIVE', () => {
    const line = manifest.split('\n').find((l) => l.includes("domain: 'creatures'"));
    expect(line).toBeTruthy();
    expect(line).toContain("dataTier: 'REAL_LIVE'");
  });

  it('useDepthBadge carries an honest creatures override caption', () => {
    const start = hook.indexOf("'creatures': {");
    expect(start).toBeGreaterThan(-1);
    const block = hook.slice(start, start + 1200);
    expect(block).toContain("label: 'Live'");
    expect(block).toContain('live world state');
    expect(block).toContain('authored taxonomy');
  });
});
