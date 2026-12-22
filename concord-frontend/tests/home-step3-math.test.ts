import { describe, it, expect } from 'vitest';
import { daysUntil, billsDueWithin, formatMoney, remainingLabel } from '@/components/household/household-math';

describe('household math (Home steps 3 and 5)', () => {
  const today = new Date(2026, 11, 17);
  it('counts whole local days', () => {
    expect(daysUntil('2026-12-20', today)).toBe(3);
    expect(daysUntil('2026-12-15', today)).toBe(-2);
    expect(daysUntil('', today)).toBe(999);
  });
  it('bills due within 30 days skips paid, income and far-off bills', () => {
    const bills = [
      { dueDate: '2026-12-20' }, { dueDate: '2026-12-20', isPaid: true }, { dueDate: '2026-12-20', entryType: 'income' },
      { dueDate: '2027-03-01' }, { dueDate: '2026-12-10' },
    ];
    expect(billsDueWithin(bills, 30, today)).toHaveLength(1);
  });
  it('money uses a real minus sign', () => {
    expect(formatMoney(1200)).toBe('$1,200.00');
    expect(formatMoney(-45)).toBe('\u2212$45.00');
    expect(formatMoney(NaN)).toBe('$0.00');
  });
  it('remaining needs income', () => {
    expect(remainingLabel(0, 1200).show).toBe(false);
    expect(remainingLabel(3000, 1200)).toEqual({ show: true, value: 1800 });
  });
});
