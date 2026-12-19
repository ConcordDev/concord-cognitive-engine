import { describe, it, expect } from 'vitest';
import { formatQty, scaleIngredient, parseTimers, formatClock, safeTempFor } from '@/components/food/tin/lib';

describe('Recipe Tin helpers', () => {
  it('quantities read like a cook wrote them', () => {
    expect(formatQty(1.5)).toBe('1½');
    expect(formatQty(0.333)).toBe('⅓');
    expect(formatQty(2)).toBe('2');
    expect(formatQty(0.25)).toBe('¼');
    expect(formatQty(2.67)).toBe('2⅔');
    expect(formatQty(0)).toBe('');
  });
  it('scales 4 → 6 servings across every line, and rolls units up', () => {
    const flour = scaleIngredient({ item: 'flour', qty: 2, unit: 'cup' }, 6 / 4);
    expect(flour.text).toBe('3 cup flour');
    const sugar = scaleIngredient({ item: 'sugar', qty: 500, unit: 'g' }, 6 / 4);
    expect(sugar.text).toBe('750 g sugar');
    const big = scaleIngredient({ item: 'sugar', qty: 500, unit: 'g' }, 3);
    expect(big.text).toBe('1½ kg sugar');
    expect(scaleIngredient({ item: 'oil', qty: 3, unit: 'tsp' }, 1).text).toBe('1 tbsp oil');
  });
  it('"a pinch" and "to taste" are left as written', () => {
    const s = scaleIngredient({ item: 'a pinch of salt', qty: null, unit: '', raw: 'a pinch of salt' }, 3);
    expect(s.text).toBe('a pinch of salt');
  });
  it('timers come from the step text', () => {
    expect(parseTimers('Simmer for 10 minutes, stirring.')).toEqual([600]);
    expect(parseTimers('Bake 1 hour 15 minutes.')).toEqual([4500]);
    expect(parseTimers('Cook 2-3 minutes each side.')).toEqual([180]);
    expect(parseTimers('Rest for 30 seconds')).toEqual([30]);
    expect(parseTimers('Stir until smooth.')).toEqual([]);
    expect(formatClock(600)).toBe('10:00');
    expect(formatClock(4500)).toBe('1:15:00');
  });
  it('safe temperatures follow the USDA table', () => {
    expect(safeTempFor('Roast the chicken until golden')?.f).toBe(165);
    expect(safeTempFor('Grill the pork chops')?.f).toBe(145);
    expect(safeTempFor('Form the ground beef into patties')?.f).toBe(160);
    expect(safeTempFor('Bake the salmon')?.f).toBe(145);
    expect(safeTempFor('Whisk the flour and milk')).toBeNull();
  });
});

import { parseIngredientLine, ingredientToLine } from '@/components/food/tin/lib';
describe('ingredient lines', () => {
  it('parses quantities, units and fractions', () => {
    expect(parseIngredientLine('2 cups flour')).toMatchObject({ qty: 2, unit: 'cup', item: 'flour' });
    expect(parseIngredientLine('1 1/2 cup milk')).toMatchObject({ qty: 1.5, unit: 'cup', item: 'milk' });
    expect(parseIngredientLine('½ tsp salt')).toMatchObject({ qty: 0.5, unit: 'tsp', item: 'salt' });
    expect(parseIngredientLine('3 eggs')).toMatchObject({ qty: 3, unit: '', item: 'eggs' });
    expect(parseIngredientLine('250 g butter')).toMatchObject({ qty: 250, unit: 'g', item: 'butter' });
  });
  it('keeps "a pinch of salt" and "salt to taste" as written', () => {
    expect(parseIngredientLine('a pinch of salt')).toMatchObject({ qty: null, item: 'a pinch of salt' });
    expect(parseIngredientLine('salt, to taste')).toMatchObject({ qty: null });
  });
  it('round-trips to a line', () => {
    expect(ingredientToLine(parseIngredientLine('1 1/2 cups milk'))).toBe('1½ cup milk');
    expect(ingredientToLine(parseIngredientLine('a pinch of salt'))).toBe('a pinch of salt');
  });
});
