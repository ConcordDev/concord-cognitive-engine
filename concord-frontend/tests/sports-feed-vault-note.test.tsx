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

describe('FIX-sports-007 — pull feed names the vault save', () => {
  const s = read('components/lens/LensFeedButton.tsx');

  it('the pre-pull descriptions name My Vault', () => {
    expect(s).toContain('Gets real items from a free public source and saves them to My Vault.');
    expect(s).toContain('Get real items from a free public source and save them to My Vault');
  });

  it('both result lines name My Vault', () => {
    expect(s).toContain('from ${result.source} to My Vault');
    expect(s).toContain('from {result.source} to My Vault');
  });
});
