/**
 * FIX-sports-007 — the feed button saved items into the user's vault
 * with only "N new from <source>" as the outcome; the
 * ticket asks for a clear note that it saves to My Vault (or a
 * preview). The shared LensFeedButton now names the My Vault save
 * before the pull (banner description + compact tooltip) and in the
 * result line on both variants.
 */
import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');

// The public curated hall is TheVault, so private saves are "your library"
// (Vault dossier item 2: "Vault" meant two things).
describe('FIX-sports-007 — pull feed names where items are saved', () => {
  const s = read('components/lens/LensFeedButton.tsx');

  it('the pre-pull descriptions name your library', () => {
    expect(s).toContain('Gets real items from a free public source and saves them to your library.');
    expect(s).toContain('Get real items from a free public source and save them to your library');
  });

  it('both result lines name your library, never My Vault', () => {
    expect(s).toContain('from ${result.source} to your library');
    expect(s).toContain('from {result.source} to your library');
    expect(s).not.toContain('My Vault');
  });
});
