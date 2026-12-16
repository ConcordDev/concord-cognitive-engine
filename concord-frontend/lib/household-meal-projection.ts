/**
 * Household meal projection — MealPlan DTUs are canonical (Lead ruling
 * (a), 2026-12-04). The planner grid and grocery aggregation read the
 * same projected set: dated DTUs land on their date+slot cell, and
 * weekday-only legacy DTUs project by weekday onto the displayed
 * Monday-start week. mealType normalizes to slot, snack included.
 * DTUs that cannot project are named, never silently dropped.
 */

import { calendarDateKey, shiftDateKey } from '@/lib/calendar-date';

export const MEAL_WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;
export const MEAL_SLOTS = ['breakfast', 'lunch', 'dinner', 'snack'] as const;
export type MealSlot = (typeof MEAL_SLOTS)[number];

export interface MealPlanDataLike {
  name?: unknown;
  date?: unknown;
  day?: unknown;
  slot?: unknown;
  mealType?: unknown;
  meal?: unknown;
  recipe?: unknown;
  servings?: unknown;
  ingredients?: unknown;
  assignedCook?: unknown;
  cook?: unknown;
  [key: string]: unknown;
}

export interface MealPlanItemLike {
  id: string;
  title?: string;
  data?: MealPlanDataLike;
}

export interface ProjectedMeal<T extends MealPlanItemLike = MealPlanItemLike> {
  id: string;
  artifactId: string;
  date: string;
  slot: MealSlot;
  day: string;
  recipe: string;
  ingredients: string[];
  servings: number;
  cook: string | null;
  legacyWeekdayOnly: boolean;
  item: T;
}

export interface UnprojectedMeal {
  id: string;
  title: string;
  reason: 'invalid_slot' | 'invalid_date' | 'missing_date';
}

const DATE_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;

export function normalizeMealSlot(value: unknown): MealSlot | null {
  const s = String(value ?? '').trim().toLowerCase();
  const singular = s === 'snacks' ? 'snack' : s;
  return (MEAL_SLOTS as readonly string[]).includes(singular) ? (singular as MealSlot) : null;
}

export function mealDateKey(value: unknown): string {
  const s = String(value ?? '').trim();
  const m = DATE_KEY.exec(s);
  if (!m) return '';
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (dt.getUTCFullYear() !== Number(m[1]) || dt.getUTCMonth() !== Number(m[2]) - 1 || dt.getUTCDate() !== Number(m[3])) return '';
  return s;
}

export function mealWeekdayIndex(dateKey: string): number {
  const m = DATE_KEY.exec(dateKey);
  if (!m) return 0;
  return (new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay() + 6) % 7;
}

export function mealWeekdayName(dateKey: string): string {
  return MEAL_WEEKDAYS[mealWeekdayIndex(dateKey)];
}

export function mealWeekDates(offset = 0, now: Date = new Date()): { day: string; date: string }[] {
  const today = calendarDateKey(now);
  const monday = shiftDateKey(today, -mealWeekdayIndex(today) + offset * 7);
  return MEAL_WEEKDAYS.map((day, i) => ({ day, date: shiftDateKey(monday, i) }));
}

function normalizeMealDay(value: unknown): number | null {
  const s = String(value ?? '').trim().toLowerCase();
  const idx = MEAL_WEEKDAYS.findIndex((d) => d.toLowerCase() === s || d.slice(0, 3).toLowerCase() === s);
  return idx >= 0 ? idx : null;
}

export function mealIngredients(value: unknown): string[] {
  const raw = Array.isArray(value) ? value : (typeof value === 'string' ? value.split(',') : []);
  return raw
    .map((x) => String(typeof x === 'string' ? x : ((x as { name?: unknown })?.name ?? '')).trim())
    .filter(Boolean)
    .slice(0, 50);
}

export function projectMealPlans<T extends MealPlanItemLike>(
  items: T[],
  weekDates: { day: string; date: string }[],
): { projected: ProjectedMeal<T>[]; unprojected: UnprojectedMeal[] } {
  const weekSet = new Set(weekDates.map((w) => w.date));
  const projected: ProjectedMeal<T>[] = [];
  const unprojected: UnprojectedMeal[] = [];
  for (const item of items) {
    const data = item.data || {};
    const recipe = String(data.recipe || data.name || item.title || 'MealPlan').trim() || 'MealPlan';
    const slot = normalizeMealSlot(data.slot ?? data.mealType ?? data.meal);
    if (!slot) {
      unprojected.push({ id: item.id, title: recipe, reason: 'invalid_slot' });
      continue;
    }
    const dated = mealDateKey(data.date);
    const dayIdx = dated ? mealWeekdayIndex(dated) : normalizeMealDay(data.day);
    if (!dated && dayIdx == null) {
      unprojected.push({ id: item.id, title: recipe, reason: data.date ? 'invalid_date' : 'missing_date' });
      continue;
    }
    const date = dated || weekDates[dayIdx as number].date;
    if (!weekSet.has(date)) continue; // dated DTU outside the displayed week
    const servingsRaw = Number(data.servings);
    projected.push({
      id: item.id,
      artifactId: item.id,
      date,
      slot,
      day: MEAL_WEEKDAYS[mealWeekdayIndex(date)],
      recipe,
      ingredients: mealIngredients(data.ingredients),
      servings: Number.isFinite(servingsRaw) && servingsRaw > 0 ? Math.max(1, Math.min(50, Math.round(servingsRaw))) : 1,
      cook: String(data.assignedCook || data.cook || '').trim() || null,
      legacyWeekdayOnly: !dated,
      item,
    });
  }
  const slotOrder: Record<MealSlot, number> = { breakfast: 0, lunch: 1, dinner: 2, snack: 3 };
  projected.sort((a, b) => a.date.localeCompare(b.date) || slotOrder[a.slot] - slotOrder[b.slot] || a.recipe.localeCompare(b.recipe) || a.id.localeCompare(b.id));
  return { projected, unprojected };
}

export function aggregateMealGroceries(projected: ProjectedMeal[]): [string, number][] {
  const agg = new Map<string, { name: string; count: number }>();
  for (const meal of projected) {
    for (const ing of meal.ingredients) {
      const key = ing.toLowerCase();
      const existing = agg.get(key);
      if (existing) existing.count += 1;
      else agg.set(key, { name: ing, count: 1 });
    }
  }
  return [...agg.values()].map((x) => [x.name, x.count] as [string, number]).sort((a, b) => a[0].localeCompare(b[0]));
}
