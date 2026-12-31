/**
 * H12 — long user text wraps instead of overflowing, and fashion names carry
 * the same 120-char bound the server already enforces (server/domains/fashion.js
 * fsClean(name, 120)). No bound is invented for lenses whose server has none.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const src = (f: string) => readFileSync(resolve(__dirname, '..', f), 'utf8');

describe('H12 long text', () => {
  it('cognitive-replay moment line wraps anywhere', () => {
    expect(src('app/lenses/cognitive-replay/page.tsx')).toMatch(/data-testid="cr-line"[^>]*break-words \[overflow-wrap:anywhere\]/);
  });
  it('a commission brief keeps its line breaks and wraps anywhere', () => {
    // The commission board replaced the older bounty cards.
    expect(src('components/bounties/board/Notice.tsx')).toContain('<div className={css.words}>{c.brief}</div>');
    expect(src('components/bounties/board/board.module.css')).toMatch(/\.words \{[^}]*white-space: pre-wrap;[^}]*overflow-wrap: anywhere;/);
  });
  it.each([
    // Items mirror fsClean(params.name, 200) = BOUNDS.TITLE; outfits/capsules stay at 120.
    // Closet items no longer hard-cap the input: an over-long name is refused by name
    // (note + create-time error) at the same BOUNDS.TITLE bound instead of truncating typing.
    ['components/fashion/FashionClosetPanel.tsx', 'form.name.trim().length > BOUNDS.TITLE'],
    ['components/fashion/FashionOutfitsPanel.tsx', 'placeholder="Outfit name" maxLength={120}'],
    ['components/fashion/FashionCapsulePanel.tsx', 'placeholder="Capsule name" maxLength={120}'],
  ])('%s caps the name at the server bound', (f, needle) => {
    expect(src(f)).toContain(needle);
  });
  it('the server bound the cap mirrors still exists', () => {
    const server = readFileSync(resolve(__dirname, '../../server/domains/fashion.js'), 'utf8');
    // Outfits + capsules: the bound now sits in strict validation
    // (fsStrict refuses an over-long name in words instead of trimming it).
    expect(server).toMatch(/fsStrict\(params\.name, 120, "(Outfit|Capsule) name"\)/);
    expect(server).toMatch(/fsClean\(params\.name, 200\)/); // wardrobe items (BOUNDS.TITLE)
  });
});
