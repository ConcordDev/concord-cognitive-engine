// §6-flagged fixer-authored gate for FIX-marketing-004 (B6).
// The light-theme override in globals.css inverts plain zinc utilities
// (.bg-zinc-900 -> near-white) but cannot match opacity-variant classes
// (bg-zinc-900/70 is a different class name). Marketing panels authored
// with opacity variants therefore stayed dark in Light theme while their
// text flipped dark — near-invisible. No zinc opacity variants may
// remain in the marketing lens surfaces.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const files = [
  ...readdirSync(join(process.cwd(), 'components/marketing'))
    // CampaignBoard is the Tier 2 light-first newsroom design (warm
    // off-white paper, cobalt ink) — its literal hexes ARE the light
    // theme, not dark panels escaping the override. Pinned separately.
    .filter((f) => f.endsWith('.tsx') && f !== 'CampaignBoard.tsx')
    .map((f) => join(process.cwd(), 'components/marketing', f)),
  join(process.cwd(), 'app/lenses/marketing/page.tsx'),
];

describe('FIX-marketing-004 light theme panels', () => {
  it('no zinc opacity-variant classes remain in marketing surfaces', () => {
    const offenders: string[] = [];
    for (const file of files) {
      const src = readFileSync(file, 'utf8');
      const hits = src.match(/zinc-\d+\/\d+/g);
      if (hits) offenders.push(`${file}: ${hits.join(', ')}`);
    }
    expect(offenders).toEqual([]);
  });

  it('no literal-hex panel backgrounds escape the override', () => {
    const offenders: string[] = [];
    for (const file of files) {
      const src = readFileSync(file, 'utf8');
      const hits = src.match(/bg-\[#[0-9a-fA-F]+\]|border-white\/\d+/g);
      if (hits) offenders.push(`${file}: ${hits.join(', ')}`);
    }
    expect(offenders).toEqual([]);
  });

  it('Campaign Board is light-first paper with cobalt ink', () => {
    const src = readFileSync(join(process.cwd(), 'components/marketing/CampaignBoard.tsx'), 'utf8');
    expect(src).toContain("const PAPER = '#faf7ef'");
    expect(src).toContain("const COBALT = '#1d4ed8'");
    expect(src).not.toMatch(/bg-zinc-9/);
  });
});
