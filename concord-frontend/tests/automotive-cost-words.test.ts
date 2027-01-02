import { describe, it, expect } from 'vitest';
import { costWords } from '@/components/automotive/Glovebox';

describe('Automotive reference cost', () => {
  it('reads without quote marks', () => {
    expect(costWords('$200-$2000')).toBe('$200-$2000');
    expect(costWords({ min: 200, max: 2000 })).toBe('$200–$2,000');
  });
});
