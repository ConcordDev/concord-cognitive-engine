import { describe, it, expect } from 'vitest';
import { waitWords } from '@/components/emergency-services/DispatchBoard';

describe('dispatch wait words', () => {
  it('turns long minute counts into hours and days', () => {
    expect(waitWords(4)).toBe('4 min');
    expect(waitWords(60)).toBe('1 h');
    expect(waitWords(95)).toBe('1 h 35 min');
    expect(waitWords(9329)).toBe('6 days');
    expect(waitWords(1440)).toBe('1 day');
  });
});
