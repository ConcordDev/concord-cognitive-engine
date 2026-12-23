import { describe, it, expect } from 'vitest';
import { getCommandPaletteLenses } from '@/lib/lens-registry';
import { fuzzyScore, scoreEntry, textScore, WEAK_MATCH } from '@/lib/palette-search';

function search(query: string): string[] {
  const hits = getCommandPaletteLenses()
    .map((l) => ({ id: l.id, s: scoreEntry(l, query) }))
    .filter((h) => h.s !== -1)
    .sort((a, b) => a.s - b.s);
  const real = hits.filter((h) => h.s < WEAK_MATCH);
  return (real.length ? real : hits).map((h) => h.id);
}

describe('palette search over the real lens list', () => {
  it('"budget" finds Finance first, and none of the old stray matches', () => {
    const ids = search('budget');
    expect(ids.slice(0, 2).sort()).toEqual(['accounting', 'finance']);
    expect(ids).not.toContain('auction');
    expect(ids).not.toContain('auctions');
  });

  it.each([
    ['exercise', 'fitness'],
    ['recipes', 'cooking'],
    ['doctor', 'healthcare'],
    ['appointment', 'calendar'],
    ['real estate', 'realestate'],
    ['song', 'music'],
    ['homework', 'education'],
  ])('"%s" lists %s in the top three', (query, id) => {
    expect(search(query).slice(0, 3)).toContain(id);
  });

  it('a typo still finds the lens', () => {
    expect(search('fnance')).toContain('finance');
  });

  it('nonsense finds nothing', () => {
    expect(search('xyznonexistent')).toEqual([]);
  });
});

describe('match rules', () => {
  it('ranks prefix over word start over inside a word', () => {
    expect(textScore('mark', 'Markets')).toBe(0);
    expect(textScore('mark', 'Stock markets')).toBe(1);
    expect(textScore('mark', 'Hallmarks')).toBe(3);
  });

  it('ignores short fragments inside unrelated words', () => {
    expect(textScore('art', 'Start')).toBe(-1);
    expect(textScore('art', 'Start with art')).toBe(1);
  });

  it('does not stitch letters together across words', () => {
    expect(fuzzyScore('budget', 'buy under the gavel, get tokens')).toBe(-1);
  });
});
