import { describe, it, expect, beforeEach } from 'vitest';
import { FIRST_DAY_MS, FIRST_SEEN_KEY, pastFirstDay } from '@/lib/first-run';

describe('pastFirstDay (the day-one rule)', () => {
  beforeEach(() => localStorage.removeItem(FIRST_SEEN_KEY));

  it('records the first visit and says no on it', () => {
    expect(pastFirstDay(1_000)).toBe(false);
    expect(localStorage.getItem(FIRST_SEEN_KEY)).toBe('1000');
  });

  it('stays no for the rest of that day, then yes', () => {
    pastFirstDay(1_000);
    expect(pastFirstDay(1_000 + FIRST_DAY_MS - 1)).toBe(false);
    expect(pastFirstDay(1_000 + FIRST_DAY_MS)).toBe(true);
  });

  it('treats a corrupt record as a first visit', () => {
    localStorage.setItem(FIRST_SEEN_KEY, 'garbage');
    expect(pastFirstDay(5_000)).toBe(false);
    expect(localStorage.getItem(FIRST_SEEN_KEY)).toBe('5000');
  });
});
