import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AWAY_AFTER_MS, installAwayMark } from '@/lib/away-mark';

const away = () => /concord_away=1/.test(document.cookie);
let stop: () => void;

describe('away mark', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-25T00:00:00Z'));
    localStorage.clear();
    stop = installAwayMark();
  });
  afterEach(() => {
    stop();
    document.cookie = 'concord_away=1; path=/; max-age=0';
    vi.useRealTimers();
  });

  it('says a tab nobody touches is away after five minutes, and clears on the next key', () => {
    vi.advanceTimersByTime(AWAY_AFTER_MS - 30_000);
    expect(away()).toBe(false);
    vi.advanceTimersByTime(30_000);
    expect(away()).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
    expect(away()).toBe(false);
  });

  it('stays here while another tab is being used', () => {
    vi.advanceTimersByTime(AWAY_AFTER_MS - 60_000);
    localStorage.setItem('concord:last-input', String(Date.now()));
    vi.advanceTimersByTime(120_000);
    expect(away()).toBe(false);
  });

  it('stops when the page goes', () => {
    stop();
    vi.advanceTimersByTime(AWAY_AFTER_MS * 2);
    expect(away()).toBe(false);
  });
});
