import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LENS_REGISTRY } from '@/lib/lens-registry';
import { SHELF } from '@/lib/shell/shelf';
import { SHELF_NAME_REDIRECT_MAP, redirectsForShelfNames, shelfNameSlug } from '@/lib/shelf-name-redirects';

// The 15 shelf names that gave "Page not found" on the Dec 25 walk.
const WALKED: Record<string, string> = {
  writing: 'creative-writing', operations: 'manufacturing', messages: 'message', home: 'household',
  earth: 'environment', mine: 'mining', sky: 'astronomy', language: 'linguistics',
  'mind-of-concord': 'cognition', darkroom: 'photos', 'public-safety': 'law-enforcement',
  concordia: 'world', 'real-estate': 'realestate', 'auction-house': 'market', telecom: 'telecommunications',
};

describe('shelf app name redirects', () => {
  it('sends each walked app name to its home lens', () => {
    for (const [name, lens] of Object.entries(WALKED)) {
      expect(SHELF_NAME_REDIRECT_MAP[`/lenses/${name}`], name).toBe(`/lenses/${lens}`);
    }
  });

  it('slugs names the way people type them', () => {
    expect(shelfNameSlug('Mind of Concord')).toBe('mind-of-concord');
    expect(shelfNameSlug('Real estate')).toBe('real-estate');
  });

  it('never aliases a path that is already a lens page or registry route', () => {
    const paths = new Set(LENS_REGISTRY.map((lens) => lens.path));
    for (const r of redirectsForShelfNames(SHELF)) {
      expect(paths.has(r.source), r.source).toBe(false);
      const dir = resolve(__dirname, '../../app', r.source.slice(1));
      expect(existsSync(dir), r.source).toBe(false);
    }
  });

  it('every destination is a real lens page', () => {
    for (const r of redirectsForShelfNames(SHELF)) {
      expect(existsSync(resolve(__dirname, '../../app', r.destination.slice(1), 'page.tsx')), r.destination).toBe(true);
    }
  });
});
