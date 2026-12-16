/**
 * Household meal projection pin — MealPlan DTUs project by date+slot;
 * weekday-only legacy DTUs land on the displayed Monday-start week;
 * snack normalizes; unprojectable DTUs are named; groceries aggregate
 * the same projected set.
 */
import { describe, it, expect } from 'vitest';
import {
  aggregateMealGroceries,
  mealWeekDates,
  projectMealPlans,
} from '@/lib/household-meal-projection';

const WEEK = [
  { day: 'Monday', date: '2026-06-01' },
  { day: 'Tuesday', date: '2026-06-02' },
  { day: 'Wednesday', date: '2026-06-03' },
  { day: 'Thursday', date: '2026-06-04' },
  { day: 'Friday', date: '2026-06-05' },
  { day: 'Saturday', date: '2026-06-06' },
  { day: 'Sunday', date: '2026-06-07' },
];

describe('household meal projection', () => {
  it('projects a weekday-only DTU onto the displayed week and aggregates groceries from it', () => {
    const { projected, unprojected } = projectMealPlans([
      { id: 'a1', title: 'Taco night', data: { day: 'Monday', mealType: 'dinner', recipe: 'Tacos', ingredients: ['Beef', 'tortilla'], servings: 4, assignedCook: 'Sam' } },
    ], WEEK);
    expect(unprojected).toEqual([]);
    expect(projected).toHaveLength(1);
    expect(projected[0].date).toBe('2026-06-01');
    expect(projected[0].slot).toBe('dinner');
    expect(projected[0].legacyWeekdayOnly).toBe(true);
    expect(aggregateMealGroceries(projected)).toEqual([['Beef', 1], ['tortilla', 1]]);
  });

  it('keeps dated DTUs in their own week and normalizes Snack', () => {
    const items = [
      { id: 'a2', title: 'Trail mix', data: { date: '2026-06-03', mealType: 'Snack', recipe: 'Trail mix', ingredients: ['nuts'] } },
      { id: 'a3', title: 'Next week soup', data: { date: '2026-06-09', slot: 'lunch', recipe: 'Soup', ingredients: ['stock'] } },
    ];
    const { projected } = projectMealPlans(items, WEEK);
    expect(projected.map((p) => p.id)).toEqual(['a2']);
    expect(projected[0].slot).toBe('snack');
    expect(projected[0].legacyWeekdayOnly).toBe(false);
  });

  it('names DTUs that cannot project instead of dropping them', () => {
    const { projected, unprojected } = projectMealPlans([
      { id: 'bad-slot', title: 'Brunch', data: { date: '2026-06-02', mealType: 'brunch', recipe: 'Brunch' } },
      { id: 'no-date', title: 'Someday stew', data: { mealType: 'dinner', recipe: 'Stew' } },
    ], WEEK);
    expect(projected).toEqual([]);
    expect(unprojected).toEqual([
      { id: 'bad-slot', title: 'Brunch', reason: 'invalid_slot' },
      { id: 'no-date', title: 'Stew', reason: 'missing_date' },
    ]);
  });

  it('mealWeekDates is Monday-start and offset-aware', () => {
    const wed = new Date(2026, 5, 3, 12, 0, 0); // Wed 2026-06-03 local
    expect(mealWeekDates(0, wed)[0]).toEqual({ day: 'Monday', date: '2026-06-01' });
    expect(mealWeekDates(1, wed)[0]).toEqual({ day: 'Monday', date: '2026-06-08' });
    expect(mealWeekDates(-1, wed)[6]).toEqual({ day: 'Sunday', date: '2026-05-31' });
  });
});
