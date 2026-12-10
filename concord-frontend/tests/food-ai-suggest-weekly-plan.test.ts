import { describe, it, expect } from "vitest";
import {
  suggestWeeklyMeals,
  SUGGEST_DAYS,
  SUGGEST_MEAL_TYPES,
  type SuggestRecipe,
} from "@/components/food/mealPlanSuggest";

// FIX-food-002 / FIX-food-003: AI Suggest on the Meal Plan tab used to
// answer nothing on either corpus state — silent return with no recipes,
// and a scored macro result that never rendered with recipes. The cure
// fills the week's empty slots from the real recipe library (and the
// caller shows a refusal notice when there is nothing to fill from).
// These tests fail on the old bytes: the helper module does not exist
// there, so the import itself fails.

const oneRecipe: SuggestRecipe[] = [{ id: "r1", title: "Tomato Pasta", calories: 520 }];

describe("suggestWeeklyMeals", () => {
  it("returns no assignments when the recipe corpus is empty", () => {
    expect(suggestWeeklyMeals([], [])).toEqual([]);
  });

  it("fills every empty Breakfast/Lunch/Dinner slot for a full week", () => {
    const assignments = suggestWeeklyMeals(oneRecipe, []);
    expect(assignments).toHaveLength(7 * 3);
    expect(assignments[0]).toEqual({
      day: "Monday",
      mealType: "Breakfast",
      recipeId: "r1",
      title: "Tomato Pasta",
      calories: 520,
    });
    expect(assignments[20]).toEqual({
      day: "Sunday",
      mealType: "Dinner",
      recipeId: "r1",
      title: "Tomato Pasta",
      calories: 520,
    });
    // Every day x meal-type pair appears exactly once.
    const keys = new Set(assignments.map((a) => `${a.day}|${a.mealType}`));
    expect(keys.size).toBe(21);
    for (const day of SUGGEST_DAYS) {
      for (const mealType of SUGGEST_MEAL_TYPES) {
        expect(keys.has(`${day}|${mealType}`)).toBe(true);
      }
    }
  });

  it("skips slots that already have a meal", () => {
    const existing = [
      { day: "Monday", mealType: "Breakfast" },
      { day: "Wednesday", mealType: "Dinner" },
    ];
    const assignments = suggestWeeklyMeals(oneRecipe, existing);
    expect(assignments).toHaveLength(19);
    expect(
      assignments.some((a) => a.day === "Monday" && a.mealType === "Breakfast"),
    ).toBe(false);
    expect(
      assignments.some((a) => a.day === "Wednesday" && a.mealType === "Dinner"),
    ).toBe(false);
  });

  it("treats a stored lowercase mealType as occupying the slot", () => {
    // The workbench stores mealType lowercase ('breakfast'); the grid
    // capitalises it for matching. The helper must match either way.
    const existing = [{ day: "Monday", mealType: "breakfast" }];
    const assignments = suggestWeeklyMeals(oneRecipe, existing);
    expect(assignments).toHaveLength(20);
    expect(
      assignments.some((a) => a.day === "Monday" && a.mealType === "Breakfast"),
    ).toBe(false);
  });

  it("cycles through several recipes in library order", () => {
    const recipes: SuggestRecipe[] = [
      { id: "r1", title: "Pasta", calories: 500 },
      { id: "r2", title: "Salad", calories: 300 },
      { id: "r3", title: "Soup", calories: 200 },
    ];
    const assignments = suggestWeeklyMeals(recipes, []);
    expect(assignments[0].recipeId).toBe("r1");
    expect(assignments[1].recipeId).toBe("r2");
    expect(assignments[2].recipeId).toBe("r3");
    expect(assignments[3].recipeId).toBe("r1");
  });

  it("defaults a missing calorie count to 0 rather than NaN", () => {
    const assignments = suggestWeeklyMeals([{ id: "r9", title: "Mystery Stew" }], []);
    expect(assignments[0].calories).toBe(0);
  });
});
