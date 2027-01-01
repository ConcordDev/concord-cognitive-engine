import { describe, it, expect } from 'vitest';
import { reasonWords } from '@/components/news/room/roomApi';

describe('News feed reasons', () => {
  it('turn codes into words', () => {
    expect(reasonWords(['upstream_error: fetch failed'])).toBe('A news source could not be reached.');
    expect(reasonWords(['upstream_backoff'])).toMatch(/rate-limiting/);
    expect(reasonWords(['upstream_error: a', 'upstream_error: b'])).toBe('A news source could not be reached.');
  });
});
