import { describe, it, expect } from 'vitest';
import { since } from '@/components/news/room/roomApi';

describe('news pull age', () => {
  const now = Date.parse('2027-01-01T12:00:00Z');
  it('reads ISO, epoch milliseconds and epoch seconds the same way', () => {
    expect(since('2027-01-01T11:00:00Z', now)).toBe('1h');
    expect(since(now - 3600_000, now)).toBe('1h');
    expect(since(String(now - 3600_000), now)).toBe('1h');
    expect(since(Math.round((now - 7200_000) / 1000), now)).toBe('2h');
  });
  it('never says NaN', () => {
    expect(since('not a date', now)).toBe('');
    expect(since(null, now)).toBe('');
  });
});
