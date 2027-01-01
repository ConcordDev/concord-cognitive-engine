// Podcast show page: long back catalogs load in pages, and a feed
// older than a day counts as due a check when its page opens.
import { describe, it, expect } from 'vitest';
import { EPISODE_PAGE, feedIsStale } from '@/components/podcast/press/Rooms';

describe('podcast show page paging and feed freshness', () => {
  it('pages episodes twenty at a time', () => {
    expect(EPISODE_PAGE).toBe(20);
  });
  it('a feed last read over a day ago, or never, is stale', () => {
    const now = Date.parse('2027-01-01T12:00:00Z');
    expect(feedIsStale('2026-12-25T09:00:00Z', now)).toBe(true);
    expect(feedIsStale(null, now)).toBe(true);
    expect(feedIsStale('not a date', now)).toBe(true);
    expect(feedIsStale('2027-01-01T11:00:00Z', now)).toBe(false);
    expect(feedIsStale('2026-12-31T12:00:00Z', now)).toBe(true);
  });
});
