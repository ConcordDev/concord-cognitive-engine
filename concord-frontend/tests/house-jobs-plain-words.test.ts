import { describe, it, expect } from 'vitest';
import { plainDay, everyWords } from '@/components/home-improvement/MaintenanceReminders';

describe('house jobs read in plain words', () => {
  it('writes dates out on the day they say', () => {
    expect(plainDay('2026-12-25')).toBe('Dec 25, 2026');
    expect(plainDay('')).toBe('');
  });
  it('says how often in words', () => {
    expect([everyWords(365), everyWords(30), everyWords(7), everyWords(730)]).toEqual(['every year', 'every 30 days', 'every week', 'every 2 years']);
  });
});
