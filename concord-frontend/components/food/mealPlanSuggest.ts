// FIX-food-002 / FIX-food-003: AI Suggest plan builder.
//
// The Meal Plan tab's "AI Suggest" button used to call the generic
// handleAction('suggestMeals'), which (a) silently returned when the
// recipe corpus was empty (no target item -> `if (!targetId) return`),
// and (b) even with recipes ran a macro that scores an artifact's own
// embedded `recipes` array — which a recipe item never carries — and
// whose result never rendered on the meal-plan tab anyway (the tab
// early-returns before the Action Result panel, which has no
// `suggestions` branch). So the grid stayed empty at 0cal with no
// refusal text on either corpus state.
//
// This helper is the plan half of the cure: given the user's real
// recipe items and the week's existing plan items, it returns one
// assignment per EMPTY Breakfast/Lunch/Dinner slot, cycling the
// recipes in library order. The caller creates a MealPlan item per
// assignment (via createMealPlan) and shows a refusal notice when
// there are no recipes at all, or a "week already full" notice when
// there is nothing to fill — so the button always answers in words.

export interface SuggestRecipe {
  id: string;
  title: string;
  calories?: number;
}

export interface SuggestExisting {
  day: string;
  mealType: string;
}

export interface SuggestAssignment {
  day: string;
  mealType: string;
  recipeId: string;
  title: string;
  calories: number;
}

export const SUGGEST_DAYS = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
] as const;

export const SUGGEST_MEAL_TYPES = ['Breakfast', 'Lunch', 'Dinner'] as const;

function normMealType(mealType: string): string {
  return mealType.trim().toLowerCase();
}

export function suggestWeeklyMeals(
  recipes: SuggestRecipe[],
  existing: SuggestExisting[],
  days: readonly string[] = SUGGEST_DAYS,
  mealTypes: readonly string[] = SUGGEST_MEAL_TYPES,
): SuggestAssignment[] {
  if (recipes.length === 0) return [];
  const occupied = new Set(
    existing.map((m) => `${m.day}|${normMealType(m.mealType)}`),
  );
  const assignments: SuggestAssignment[] = [];
  let i = 0;
  for (const day of days) {
    for (const mealType of mealTypes) {
      if (occupied.has(`${day}|${normMealType(mealType)}`)) continue;
      const recipe = recipes[i % recipes.length];
      assignments.push({
        day,
        mealType,
        recipeId: recipe.id,
        title: recipe.title,
        calories: Number.isFinite(recipe.calories) ? Number(recipe.calories) : 0,
      });
      i += 1;
    }
  }
  return assignments;
}
