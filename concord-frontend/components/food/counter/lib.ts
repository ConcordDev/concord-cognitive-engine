// Pure helpers for the Counter: scaling that reads like a cook wrote it, timers pulled from
// step text, and USDA safe minimum temperatures. No network, no state.

export interface Ingredient { item: string; qty: number | null; unit: string; raw?: string; aisle?: string | null }
export interface Recipe {
  id: string; title: string; slot: string; servings: number;
  prepMin: number; cookMin: number; notes: string; tags: string[];
  ingredients: Ingredient[]; steps: string[];
  sourceUrl: string; sourceDomain: string;
  calories: number; protein: number; carbs: number; fat: number;
  avgRating: number; ratingCount: number; cookCount: number; lastCookedAt: string | null; photoCount: number;
  createdAt?: string; minted?: boolean;
  usdaNutrition?: UsdaNutrition;
}

/** USDA FoodData Central figures worked out on the server (food.recipe-nutrition-usda). */
export interface UsdaNutrition {
  total: { kcal: number; protein: number; fat: number; carbs: number };
  perServing: { kcal: number; protein: number; fat: number; carbs: number };
  servings: number; counted: number; notCounted: number; partial: boolean; hasApprox: boolean;
  lines: { ingredient: string; counted: boolean; approx?: boolean; grams?: number; why?: string; kcal?: number | null; match?: { fdcId: number; description: string } }[];
  source: string; computedAt: string;
}

/** 1.5 → "1½", 0.333 → "⅓". Odd values fall back to a trimmed decimal. */
export function formatQty(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '';
  const whole = Math.floor(n + 1e-9);
  const frac = n - whole;
  const nice: [number, string][] = [[0, ''], [0.125, '⅛'], [0.25, '¼'], [1 / 3, '⅓'], [0.5, '½'], [2 / 3, '⅔'], [0.75, '¾'], [1, '']];
  for (const [v, sym] of nice) {
    if (Math.abs(frac - v) < 0.02) {
      const w = v === 1 ? whole + 1 : whole;
      if (w === 0 && sym) return sym;
      return `${w || ''}${sym}` || '0';
    }
  }
  return String(Math.round(n * 100) / 100);
}

// Units roll up one rung when the number gets big: 1000 g → 1 kg, 1000 ml → 1 l, 3 tsp → 1 tbsp, 16 tbsp → 1 cup.
const ROLLUPS: Record<string, { to: string; per: number }> = {
  g: { to: 'kg', per: 1000 }, ml: { to: 'l', per: 1000 },
  tsp: { to: 'tbsp', per: 3 }, tbsp: { to: 'cup', per: 16 }, oz: { to: 'lb', per: 16 },
};
const ALIASES: Record<string, string> = { gram: 'g', grams: 'g', kilogram: 'kg', kilograms: 'kg', milliliter: 'ml', milliliters: 'ml', liter: 'l', liters: 'l', teaspoon: 'tsp', teaspoons: 'tsp', tablespoon: 'tbsp', tablespoons: 'tbsp', cups: 'cup', ounce: 'oz', ounces: 'oz', pound: 'lb', pounds: 'lb', lbs: 'lb' };

export function normalizeUnit(unit: string): string {
  const u = (unit || '').toLowerCase().trim();
  return ALIASES[u] || u;
}

export function scaleIngredient(ing: Ingredient, factor: number): { qty: number | null; unit: string; text: string } {
  const unit = normalizeUnit(ing.unit);
  if (ing.qty == null) return { qty: null, unit, text: ing.raw || ing.item }; // "a pinch", "to taste": left as written
  let qty = ing.qty * factor; let u = unit;
  const roll = ROLLUPS[u];
  if (roll && qty >= roll.per) { qty /= roll.per; u = roll.to; }
  if (u === 'item') u = '';
  const q = formatQty(qty);
  return { qty, unit: u, text: [q, u, ing.item].filter(Boolean).join(' ') };
}

/** "simmer 10 minutes" → [600]; "bake 1 hour 15 minutes" → [4500]; "2-3 minutes" → [180] (the longer end). */
export function parseTimers(text: string): number[] {
  const out: number[] = [];
  const re = /(\d+(?:\.\d+)?)(?:\s*(?:-|–|to)\s*(\d+(?:\.\d+)?))?\s*(hours?|hrs?|h|minutes?|mins?|min|seconds?|secs?)\b(?:\s*(?:and\s*)?(\d+)\s*(minutes?|mins?|min)\b)?/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const n = Number(m[2] || m[1]);
    const unit = m[3].toLowerCase();
    let sec = unit.startsWith('h') ? n * 3600 : unit.startsWith('s') ? n : n * 60;
    if (m[4]) sec += Number(m[4]) * 60;
    if (sec > 0 && sec <= 24 * 3600) out.push(Math.round(sec));
  }
  return out;
}

/**
 * The ingredients a method step mentions, by name, in recipe order. A name
 * counts when the whole name or its last word appears as a word in the step
 * (so "olive oil" matches "warm the oil"), with a plural or singular form.
 * Lines without a usable name are never matched.
 */
export function stepIngredients(step: string, ingredients: Ingredient[]): number[] {
  const text = ` ${step.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ')} `;
  const has = (w: string) => w.length > 2 && (text.includes(` ${w} `) || text.includes(` ${w}s `) || text.includes(` ${w}es `) || (w.endsWith('s') && text.includes(` ${w.slice(0, -1)} `)));
  const out: number[] = [];
  ingredients.forEach((g, n) => {
    const name = (g.item || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').trim().replace(/\s+/g, ' ');
    if (!name) return;
    const last = name.split(' ').pop() || '';
    if (has(name) || has(last)) out.push(n);
  });
  return out;
}

export function formatClock(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const r = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
}

// USDA safe minimum internal temperatures (FoodSafety.gov), °F with °C. Matched on the step text.
export interface SafeTemp { label: string; f: number; c: number; restMin?: number }
const SAFE: { re: RegExp; t: SafeTemp }[] = [
  { re: /\b(chicken|turkey|duck|poultry|goose)\b/i, t: { label: 'Poultry', f: 165, c: 74 } },
  { re: /\b(ground|minced|mince|burger|meatball|meatloaf|sausage)\b.*\b(beef|pork|veal|lamb)\b|\b(beef|pork|veal|lamb)\b.*\b(ground|minced|burger|meatball|meatloaf)\b|\bhamburger\b/i, t: { label: 'Ground meat', f: 160, c: 71 } },
  { re: /\b(pork|ham)\b/i, t: { label: 'Pork', f: 145, c: 63, restMin: 3 } },
  { re: /\b(steak|beef|lamb|veal|roast)\b/i, t: { label: 'Beef, lamb, veal', f: 145, c: 63, restMin: 3 } },
  { re: /\b(fish|salmon|cod|tuna|trout|shrimp|prawn|seafood|haddock)\b/i, t: { label: 'Fish and shellfish', f: 145, c: 63 } },
  { re: /\b(egg dish|casserole|frittata|quiche|leftovers?|reheat)\b/i, t: { label: 'Casseroles, egg dishes, reheated food', f: 165, c: 74 } },
];
export function safeTempFor(stepText: string): SafeTemp | null {
  for (const { re, t } of SAFE) if (re.test(stepText)) return t;
  return null;
}

const VULGAR: Record<string, number> = { '½': 0.5, '⅓': 1 / 3, '⅔': 2 / 3, '¼': 0.25, '¾': 0.75, '⅛': 0.125 };
const KNOWN_UNITS = new Set(['cup', 'tbsp', 'tsp', 'g', 'kg', 'ml', 'l', 'oz', 'lb', 'clove', 'cloves', 'can', 'cans', 'slice', 'slices', 'stick', 'sticks', 'bunch', 'pinch', 'dash', 'package', 'packages', 'piece', 'pieces']);

/** "1 1/2 cups milk" → {qty 1.5, unit 'cup', item 'milk'}; "a pinch of salt" → qty null, kept as written. */
export function parseIngredientLine(line: string): Ingredient {
  const raw = line.trim();
  if (!raw) return { item: '', qty: null, unit: '' };
  let rest = raw; let qty = 0; let found = false;
  const mixed = /^(\d+)\s+(\d+)\/(\d+)\s+/.exec(rest);
  const frac = /^(\d+)\/(\d+)\s+/.exec(rest);
  const uni = /^(\d+)?\s*([½⅓⅔¼¾⅛])\s*/.exec(rest);
  const dec = /^(\d+(?:\.\d+)?)\s*/.exec(rest);
  if (mixed) { qty = Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]); rest = rest.slice(mixed[0].length); found = true; }
  else if (frac) { qty = Number(frac[1]) / Number(frac[2]); rest = rest.slice(frac[0].length); found = true; }
  else if (uni) { qty = (Number(uni[1]) || 0) + VULGAR[uni[2]]; rest = rest.slice(uni[0].length); found = true; }
  else if (dec) { qty = Number(dec[1]); rest = rest.slice(dec[0].length); found = true; }
  if (!found || !(qty > 0)) return { item: raw, qty: null, unit: '', raw };
  const m = /^([A-Za-z]+)\.?\s+(?:of\s+)?(.+)$/.exec(rest);
  if (m && KNOWN_UNITS.has(normalizeUnit(m[1]))) return { item: m[2].trim(), qty, unit: normalizeUnit(m[1]), raw };
  return { item: rest.trim() || raw, qty, unit: '', raw };
}

export function ingredientToLine(i: Ingredient): string {
  if (i.qty == null) return i.raw || i.item;
  return [formatQty(i.qty), i.unit && i.unit !== 'item' ? i.unit : '', i.item].filter(Boolean).join(' ');
}
