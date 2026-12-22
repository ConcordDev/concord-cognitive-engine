import { describe, it, expect } from 'vitest';
import { withGaps } from '@/components/hr/blsGaps';

describe('withGaps', () => {
  it('draws a month BLS left out as a break, not zero', () => {
    const out = withGaps([
      { year: '2025', period: 'M08', value: 10 },
      { year: '2025', period: 'M09', value: 11 },
      { year: '2025', period: 'M12', value: 12 },
    ]);
    expect(out.map((p) => p.time)).toEqual(['2025-08-01', '2025-09-01', '2025-10-01', '2025-11-01', '2025-12-01']);
    expect(out[2].value).toBeUndefined();
    expect(out[3].value).toBeUndefined();
    expect(out.every((p) => p.value !== 0)).toBe(true);
  });
  it('treats a null value (BLS dash) as a break', () => {
    const out = withGaps([{ year: '2025', period: 'M01', value: 5 }, { year: '2025', period: 'M02', value: null }, { year: '2025', period: 'M03', value: 6 }]);
    expect(out[1]).toEqual({ time: '2025-02-01' });
  });
  it('sorts newest-first input and keeps annual series as given', () => {
    expect(withGaps([{ year: '2024', period: 'A01', value: 2 }, { year: '2023', period: 'A01', value: 1 }]).map((p) => p.value)).toEqual([1, 2]);
    expect(withGaps([])).toEqual([]);
  });
});
