import { describe, expect, it } from 'vitest';
import { heirSlotPriceCc } from '@/components/inheritance/inheritance-shared';

describe('heir slot price', () => {
  it('refuses 0 and a blank, and keeps a valid price', () => {
    expect(heirSlotPriceCc('0')).toBeNull();
    expect(heirSlotPriceCc('10')).toBe(10);
    expect(heirSlotPriceCc('')).toBeNull();
    expect(heirSlotPriceCc('nope')).toBeNull();
    expect(heirSlotPriceCc('-1')).toBeNull();
  });
});
