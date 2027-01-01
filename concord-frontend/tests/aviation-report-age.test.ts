// Aviation briefing ages: a METAR is dated by when it was observed, so a
// fresh report never reads as "in the future", and a TAF inside its
// validity is current, not stale.
import { describe, it, expect } from 'vitest';
import { ageWords, tafAgeWords } from '@/components/aviation/KneeboardChart';

const now = Date.parse('2027-01-01T03:58:00Z');
const sec = (iso: string) => Math.round(Date.parse(iso) / 1000);

describe('aviation report ages', () => {
  it('a METAR observed at 03:51Z reads 7 min old at 03:58Z', () => {
    expect(ageWords(sec('2027-01-01T03:51:00Z'), now)).toBe('7 min old');
  });
  it('the rounded 04:00Z report hour is within clock drift, not the future', () => {
    expect(ageWords('2027-01-01T04:00:00Z', now)).toBe('just now');
    expect(ageWords('2027-01-01T05:00:00Z', now)).toMatch(/ahead of this clock/);
  });
  it('an old METAR is stale', () => {
    expect(ageWords(sec('2026-12-31T20:00:00Z'), now)).toMatch(/8 h old — stale/);
  });
  it('a 5-hour-old TAF inside its validity is current', () => {
    expect(tafAgeWords('2026-12-31T23:00:00Z', '2027-01-02T00:00:00Z', now)).toBe('issued 5 h ago');
  });
  it('a TAF past its validity is stale', () => {
    expect(tafAgeWords('2026-12-30T23:00:00Z', '2026-12-31T23:00:00Z', now)).toMatch(/stale/);
  });
});
