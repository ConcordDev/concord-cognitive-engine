// The plate: every recipe without a photo is drawn as a plate seen from above, and what is on the
// plate comes from the recipe's own ingredient list (greens are green because the recipe has
// spinach in it). Same recipe, same plate, every time: positions are seeded from the recipe id.
// Nothing here is invented: a recipe with no ingredients gets an empty plate.
import type { Recipe } from './lib';

export type FoodGroup = 'green' | 'red' | 'orange' | 'yellow' | 'brown' | 'starch' | 'white' | 'pink' | 'purple' | 'dark';

const GROUP_WORDS: [FoodGroup, string[]][] = [
  ['green', ['spinach', 'kale', 'lettuce', 'basil', 'parsley', 'cilantro', 'coriander', 'herb', 'herbs', 'broccoli', 'pea', 'peas', 'zucchini', 'courgette', 'cucumber', 'avocado', 'celery', 'scallion', 'scallions', 'leek', 'leeks', 'chive', 'chives', 'mint', 'dill', 'arugula', 'rocket', 'cabbage', 'green bean', 'green beans', 'asparagus', 'lime', 'pesto', 'edamame', 'bok choy', 'chard', 'jalapeno', 'green pepper']],
  ['red', ['tomato', 'tomatoes', 'red pepper', 'bell pepper', 'beet', 'beetroot', 'strawberry', 'strawberries', 'raspberry', 'raspberries', 'chili', 'chilli', 'chilies', 'cherry', 'cherries', 'paprika', 'harissa', 'ketchup', 'cranberry', 'cranberries', 'radish', 'watermelon', 'pomegranate', 'sriracha', 'marinara']],
  ['orange', ['carrot', 'carrots', 'squash', 'pumpkin', 'sweet potato', 'orange', 'oranges', 'mango', 'apricot', 'apricots', 'peach', 'peaches', 'turmeric', 'curry', 'butternut', 'cantaloupe', 'papaya']],
  ['yellow', ['egg', 'eggs', 'yolk', 'corn', 'lemon', 'lemons', 'cheese', 'cheddar', 'butter', 'banana', 'bananas', 'pineapple', 'mustard', 'polenta', 'saffron', 'honey', 'yellow pepper', 'parmesan', 'gruyere']],
  ['brown', ['beef', 'steak', 'mince', 'mushroom', 'mushrooms', 'chocolate', 'cocoa', 'bread', 'toast', 'lentil', 'lentils', 'walnut', 'walnuts', 'pecan', 'pecans', 'almond', 'almonds', 'peanut', 'peanuts', 'peanut butter', 'coffee', 'cinnamon', 'brown sugar', 'maple syrup', 'chicken', 'turkey', 'sausage', 'lamb', 'duck', 'pinto beans', 'gravy', 'stock', 'broth', 'onion', 'onions', 'shallot', 'shallots', 'ginger', 'hazelnut']],
  ['starch', ['rice', 'pasta', 'spaghetti', 'noodle', 'noodles', 'flour', 'potato', 'potatoes', 'oat', 'oats', 'chickpea', 'chickpeas', 'tofu', 'couscous', 'quinoa', 'barley', 'tortilla', 'tortillas', 'bun', 'buns', 'breadcrumbs', 'cracker', 'crackers', 'pita', 'bagel', 'cannellini', 'white beans', 'macaroni', 'penne', 'orzo', 'gnocchi', 'dough']],
  ['white', ['milk', 'cream', 'yogurt', 'yoghurt', 'cauliflower', 'coconut', 'coconut milk', 'garlic', 'sugar', 'mozzarella', 'ricotta', 'feta', 'sour cream', 'mayonnaise', 'mayo', 'cod', 'tahini', 'parsnip', 'turnip', 'cream cheese', 'buttermilk', 'vanilla']],
  ['pink', ['pork', 'ham', 'bacon', 'shrimp', 'prawn', 'prawns', 'salmon', 'trout', 'tuna', 'prosciutto', 'grapefruit', 'rhubarb', 'lobster', 'crab', 'fish']],
  ['purple', ['eggplant', 'aubergine', 'red onion', 'red cabbage', 'blueberry', 'blueberries', 'plum', 'plums', 'grape', 'grapes', 'fig', 'figs', 'blackberry', 'blackberries', 'purple', 'beets']],
  ['dark', ['black beans', 'olive', 'olives', 'soy sauce', 'soy', 'seaweed', 'nori', 'balsamic', 'black pepper', 'sesame', 'poppy', 'kidney beans', 'raisin', 'raisins', 'prune', 'prunes', 'dates', 'molasses', 'worcestershire', 'miso']],
];

// Longest phrases first so "red onion" wins over "onion" and "peanut butter" over "butter".
const PHRASES: [string, FoodGroup][] = GROUP_WORDS
  .flatMap(([g, words]) => words.map((w) => [w, g] as [string, FoodGroup]))
  .sort((a, b) => b[0].length - a[0].length);

export function groupOf(item: string): FoodGroup | null {
  const n = ` ${String(item || '').toLowerCase().replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim()} `;
  // a plural on the last word still counts: "red onions" is "red onion"
  for (const [w, g] of PHRASES) if (n.includes(` ${w} `) || n.includes(` ${w}s `) || n.includes(` ${w}es `)) return g;
  return null;
}

/** FNV-1a: a small, stable hash so the same recipe id always draws the same plate. */
export function hashSeed(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** A tiny seeded generator (mulberry32). */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface PlateBlob { group: FoodGroup; x: number; y: number; r: number; rot: number; shape: number; item: string }
export interface PlateDrawing { blobs: PlateBlob[]; known: number; unknown: number; empty: boolean }

/**
 * Lay the recipe's recognised ingredients out on a 100×100 plate. At most nine pieces; each
 * ingredient gets one, in recipe order. Unrecognised ingredients are counted, not drawn.
 */
export function drawPlate(recipe: Pick<Recipe, 'id' | 'ingredients'>): PlateDrawing {
  const rand = seeded(hashSeed(recipe.id || 'plate'));
  const groups: { g: FoodGroup; item: string }[] = [];
  let unknown = 0;
  for (const ing of recipe.ingredients || []) {
    const g = groupOf(ing.item);
    if (g) groups.push({ g, item: ing.item }); else unknown++;
  }
  const picked = groups.slice(0, 9);
  const n = picked.length;
  const blobs: PlateBlob[] = picked.map(({ g, item }, i) => {
    // A loose spiral from the middle out keeps pieces on the food well, not the rim.
    const angle = (i / Math.max(1, n)) * Math.PI * 2 + rand() * 0.9;
    const dist = n === 1 ? 0 : 6 + (i % 3) * 7 + rand() * 4;
    const r = n === 1 ? 17 : Math.max(6.5, 13 - n * 0.6 + rand() * 3);
    return { group: g, item, x: 50 + Math.cos(angle) * dist, y: 50 + Math.sin(angle) * dist, r, rot: Math.floor(rand() * 360), shape: Math.floor(rand() * 3) };
  });
  return { blobs, known: groups.length, unknown, empty: n === 0 };
}
