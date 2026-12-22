import { describe, expect, it } from 'vitest';
import { formatMoney } from '@/lib/legal-money';

describe('legal money formatting', () => {
  it('uses thousands separators and cents', () => {
    expect(formatMoney(2500)).toBe('$2,500.00');
    expect(formatMoney(5.5)).toBe('$5.50');
    expect(formatMoney(0.01)).toBe('$0.01');
  });
  it('treats missing or non-numbers as $0.00 rather than NaN', () => {
    expect(formatMoney(undefined)).toBe('$0.00');
    expect(formatMoney(NaN)).toBe('$0.00');
  });
});
