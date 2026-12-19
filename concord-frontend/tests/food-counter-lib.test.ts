import { describe, it, expect } from 'vitest';
import { formatQty, scaleIngredient, parseTimers, formatClock, safeTempFor } from '@/components/food/counter/lib';

describe('Counter helpers', () => {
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

import { parseIngredientLine, ingredientToLine } from '@/components/food/counter/lib';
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

import { drawPlate, groupOf, hashSeed } from '@/components/food/counter/plateArt';

describe('the plate is drawn from the recipe\'s own ingredients', () => {
  it('sorts ingredients into food colours, longest phrase first', () => {
    expect(groupOf('baby spinach')).toBe('green');
    expect(groupOf('2 red onions')).toBe('purple');     // "red onion" beats "onion"
    expect(groupOf('peanut butter')).toBe('brown');     // "peanut butter" beats "butter"
    expect(groupOf('unsalted butter')).toBe('yellow');
    expect(groupOf('Chopped Tomatoes')).toBe('red');
    expect(groupOf('xanthan gum')).toBeNull();
  });

  it('draws one piece per recognised ingredient, counts the rest, and caps at nine', () => {
    const d = drawPlate({ id: 'r1', ingredients: [{ item: 'rice', qty: 1, unit: 'cup' }, { item: 'xanthan gum', qty: null, unit: '' }, { item: 'peas', qty: 1, unit: 'cup' }] });
    expect(d.blobs.map((b) => b.group)).toEqual(['starch', 'green']);
    expect(d.unknown).toBe(1);
    expect(d.empty).toBe(false);
    const many = drawPlate({ id: 'r2', ingredients: Array.from({ length: 14 }, () => ({ item: 'carrot', qty: 1, unit: '' })) });
    expect(many.blobs).toHaveLength(9);
    expect(many.known).toBe(14);
  });

  it('is the same plate every time for the same recipe, and an empty plate when nothing is known', () => {
    const r = { id: 'same', ingredients: [{ item: 'egg', qty: 2, unit: '' }, { item: 'cheese', qty: 1, unit: 'cup' }] };
    expect(drawPlate(r)).toEqual(drawPlate(r));
    expect(hashSeed('same')).toBe(hashSeed('same'));
    expect(hashSeed('same')).not.toBe(hashSeed('other'));
    expect(drawPlate({ id: 'x', ingredients: [] })).toEqual({ blobs: [], known: 0, unknown: 0, empty: true });
  });

  it('keeps every piece inside the plate\'s well', () => {
    const d = drawPlate({ id: 'well', ingredients: ['rice', 'peas', 'carrot', 'egg', 'beef', 'milk', 'ham', 'fig', 'olives'].map((item) => ({ item, qty: 1, unit: '' })) });
    for (const b of d.blobs) expect(Math.hypot(b.x - 50, b.y - 50)).toBeLessThanOrEqual(34);
  });
});

describe('daysAhead: the plan and the list never cover meals already past', () => {
  it('starts today and runs to Sunday inside the current week', async () => {
    const { daysAhead } = await import('@/components/food/counter/kitchenApi');
    const mon = new Date(2026, 11, 14);
    expect(daysAhead(mon, new Date(2026, 11, 19, 18))).toEqual({ startIso: '2026-12-19', days: 2, fromToday: true });
    expect(daysAhead(mon, new Date(2026, 11, 20, 9))).toEqual({ startIso: '2026-12-20', days: 1, fromToday: true });
  });
  it('covers the whole week on its Monday, and for weeks other than this one', async () => {
    const { daysAhead } = await import('@/components/food/counter/kitchenApi');
    const mon = new Date(2026, 11, 14);
    expect(daysAhead(mon, new Date(2026, 11, 14, 7))).toEqual({ startIso: '2026-12-14', days: 7, fromToday: false });
    expect(daysAhead(mon, new Date(2026, 11, 2))).toEqual({ startIso: '2026-12-14', days: 7, fromToday: false });
    expect(daysAhead(mon, new Date(2026, 11, 28))).toEqual({ startIso: '2026-12-14', days: 7, fromToday: false });
  });
});

describe('stepIngredients: what this step needs', () => {
  it('finds whole names, last words, and plurals; ignores empty names', async () => {
    const { stepIngredients } = await import('@/components/food/counter/lib');
    const ings = [
      { item: 'pasta', qty: 200, unit: 'g' }, { item: 'canned tomatoes', qty: 400, unit: 'g' },
      { item: 'garlic', qty: 2, unit: 'clove' }, { item: 'olive oil', qty: 2, unit: 'tbsp' }, { item: '', qty: null, unit: '', raw: 'a little love' },
      { item: 'egg', qty: 2, unit: '' },
    ];
    expect(stepIngredients('Warm the oil with the sliced garlic.', ings)).toEqual([2, 3]);
    expect(stepIngredients('Add the tomatoes and simmer.', ings)).toEqual([1]);
    expect(stepIngredients('Beat the eggs.', ings)).toEqual([5]);
    expect(stepIngredients('Rest for five minutes.', ings)).toEqual([]);
  });
});
