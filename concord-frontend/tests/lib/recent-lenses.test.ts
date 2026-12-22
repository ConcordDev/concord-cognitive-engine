import { describe, it, expect, beforeEach } from 'vitest';
import { pushRecentLens, lensIdFromPath, recordLensVisit, RECENT_LENSES_KEY, RECENT_LENSES_MAX } from '@/lib/recent-lenses';

describe('recent lenses', () => {
  beforeEach(() => window.localStorage.clear());

  it('moves a lens to the front without duplicates and caps the list', () => {
    expect(pushRecentLens(['a', 'b', 'c'], 'b')).toEqual(['b', 'a', 'c']);
    expect(pushRecentLens([], 'x')).toEqual(['x']);
    const many = Array.from({ length: 20 }, (_, i) => `l${i}`);
    expect(pushRecentLens(many, 'new')).toHaveLength(RECENT_LENSES_MAX);
    expect(pushRecentLens(['a'], '')).toEqual(['a']);
  });

  it('reads the lens id from a route (sub-lens routes count as the parent)', () => {
    expect(lensIdFromPath('/lenses/music')).toBe('music');
    expect(lensIdFromPath('/lenses/code/debug')).toBe('code');
    expect(lensIdFromPath('/hub')).toBeNull();
    expect(lensIdFromPath(null)).toBeNull();
  });

  it('persists visits newest first in localStorage', () => {
    recordLensVisit('music');
    recordLensVisit('code');
    recordLensVisit('music');
    expect(JSON.parse(window.localStorage.getItem(RECENT_LENSES_KEY) || '[]')).toEqual(['music', 'code']);
  });
});
