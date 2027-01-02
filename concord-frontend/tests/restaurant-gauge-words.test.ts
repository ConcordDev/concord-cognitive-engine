import { describe, it, expect } from 'vitest';
import { gaugeWords } from '@/components/restaurant/pass/MenuRoom';

describe('Restaurant menu row', () => {
  it('shows a known plate cost even before the dish has a price', () => {
    expect(gaugeWords({ price: null, plateCost: 7.76, unknownCostLines: [] })).toBe('Costs 7.76 to make · no price yet');
    expect(gaugeWords({ price: null, plateCost: null, unknownCostLines: ['salmon'] })).toBe('No price yet');
    expect(gaugeWords({ price: 28, plateCost: null, unknownCostLines: ['salmon'] })).toBe('Cost not known: salmon');
  });
});
