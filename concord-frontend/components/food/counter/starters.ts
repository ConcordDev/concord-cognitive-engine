import type { RecipeInput } from './useRecipes';

/** Three plain recipes written for this app, so a new kitchen has something to cook on day one. */
export const STARTER_RECIPES: RecipeInput[] = [
  {
    title: 'Two-egg omelette', slot: 'Breakfast', servings: 1, prepMin: 2, cookMin: 5, tags: ['quick', 'vegetarian'],
    ingredients: [{ item: 'eggs', qty: 2, unit: '' }, { item: 'butter', qty: 1, unit: 'tsp' }, { item: 'salt', qty: null, unit: '', raw: 'a pinch of salt' }],
    steps: ['Beat the eggs with the salt.', 'Melt the butter in a small pan over medium heat.', 'Pour in the eggs. When the edges set, about 1 minute, pull them to the middle and tilt the pan.', 'When just set, fold in half and slide onto a plate.'],
  },
  {
    title: 'Plain tomato pasta', slot: 'Dinner', servings: 2, prepMin: 5, cookMin: 20, tags: ['vegetarian'],
    ingredients: [{ item: 'pasta', qty: 200, unit: 'g' }, { item: 'canned tomatoes', qty: 400, unit: 'g' }, { item: 'garlic', qty: 2, unit: 'clove' }, { item: 'olive oil', qty: 2, unit: 'tbsp' }, { item: 'salt', qty: null, unit: '', raw: 'salt to taste' }],
    steps: ['Boil the pasta in salted water for 10 minutes, or as the packet says.', 'Warm the oil with the sliced garlic in a pan for 1 minute.', 'Add the tomatoes and simmer for 10 minutes. Season with salt.', 'Drain the pasta and toss it with the sauce.'],
  },
  {
    title: 'Overnight oats', slot: 'Breakfast', servings: 1, prepMin: 5, cookMin: 0, tags: ['no-cook', 'vegetarian'],
    ingredients: [{ item: 'rolled oats', qty: 0.5, unit: 'cup' }, { item: 'milk', qty: 0.5, unit: 'cup' }, { item: 'yogurt', qty: 0.25, unit: 'cup' }],
    steps: ['Stir the oats, milk and yogurt together in a jar.', 'Cover and chill overnight, at least 6 hours.', 'Eat cold, or warm it for 1 minute.'],
  },
];
