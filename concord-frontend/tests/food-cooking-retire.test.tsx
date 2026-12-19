import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';

// Cooking folds into Food: the move-across banner, photo import, USDA estimate.
type Rec = Record<string, unknown>;
let store: Rec[] = [];
let waiting = { recipesCopied: 2, pantryCopied: 1, waiting: 3 };
const USDA = {
  total: { kcal: 872, protein: 27.57, fat: 9.81, carbs: 163.36 }, perServing: { kcal: 436, protein: 13.79, fat: 4.9, carbs: 81.68 },
  servings: 2, counted: 2, notCounted: 2, partial: true, hasApprox: true, source: 'USDA FoodData Central', computedAt: '2026-12-19T10:00:00Z',
  lines: [
    { ingredient: 'flour', counted: true, approx: false, grams: 200, kcal: 728, match: { fdcId: 1, description: 'Wheat flour, white' } },
    { ingredient: 'milk', counted: true, approx: true, grams: 237, kcal: 144, match: { fdcId: 2, description: 'Milk, whole' } },
    { ingredient: 'eggs', counted: false, why: 'counted, not weighed' },
    { ingredient: 'salt', counted: false, why: 'no amount' },
  ],
};
const base = { avgRating: 0, ratingCount: 0, cookCount: 0, lastCookedAt: null, photoCount: 0, tags: [], notes: '', prepMin: 0, cookMin: 0, sourceUrl: '', sourceDomain: '', steps: [], slot: '', calories: 0, protein: 0, carbs: 0, fat: 0 };
const run = vi.fn(async (_d: string, action: string, input: Rec = {}) => {
  if (action === 'recipe-list') return { data: { ok: true, result: { recipes: store.map((r) => ({ ...base, ingredients: [], ...r })) } } };
  if (action === 'recipe-add') { const r = { id: `r${store.length + 1}`, ...input, servings: input.servings || 1 }; store.push(r); return { data: { ok: true, result: { recipe: r } } }; }
  if (action === 'cooking-import') {
    if (input.dryRun) return { data: { ok: true, result: waiting } };
    store.push({ id: 'moved', title: 'Dal', servings: 4 });
    const r = waiting; waiting = { recipesCopied: 0, pantryCopied: 0, waiting: 0 };
    return { data: { ok: true, result: r } };
  }
  if (action === 'recipe-import-photo') return { data: { ok: true, result: { source: 'photo', recipe: { title: 'Scones', servings: null, totalTimeMin: null, prepMin: 0, cookMin: 0, sourceUrl: '', ingredients: [{ qty: 2, unit: 'cup', item: 'flour' }], steps: [{ order: 1, instruction: 'Mix.' }] } } } };
  if (action === 'recipe-nutrition-usda') { store = store.map((r) => (r.id === input.id ? { ...r, usdaNutrition: USDA } : r)); return { data: { ok: true, result: { usdaNutrition: USDA } } }; }
  const empty: Record<string, Rec> = {
    'household-allergens-get': { allergens: [], known: [] }, 'allergen-check': { flagged: [] },
    'pantry-list': { items: [] }, 'pantry-match': { matches: [] }, 'recipe-photo-list': { photos: [] },
    'meal-plan-week': { startDate: '2026-12-14', dates: [], cells: [], totalsByDay: {} }, 'recipe-cook-history': { history: [] },
  };
  if (empty[action]) return { data: { ok: true, result: empty[action] } };
  return { data: { ok: false, error: 'unknown' } };
});
vi.mock('@/lib/api/client', () => ({ lensRun: (d: string, a: string, i: Rec) => run(d, a, i), api: {} }));

import { CounterApp } from '@/components/food/counter/CounterApp';

beforeEach(() => { store = []; waiting = { recipesCopied: 2, pantryCopied: 1, waiting: 3 }; run.mockClear(); });

describe('Cooking now lives in Food', () => {
  it('offers to bring old Cooking recipes across, once, and says what it moved', async () => {
    render(<CounterApp initialRoom="tonight" />);
    const card = await screen.findByTestId('cooking-move');
    expect(card).toHaveTextContent('You have 2 recipes and 1 pantry item in the old Cooking lens.');
    fireEvent.click(within(card).getByRole('button', { name: 'Bring them here' }));
    expect(await screen.findByTestId('cooking-moved')).toHaveTextContent('Brought across 2 recipes and 1 pantry item from Cooking.');
    expect(run.mock.calls.filter((c) => c[1] === 'cooking-import' && !(c[2] as Rec).dryRun)).toHaveLength(1);
    expect(store.map((r) => r.title)).toContain('Dal');
  });

  it('with nothing waiting, no banner', async () => {
    waiting = { recipesCopied: 0, pantryCopied: 0, waiting: 0 };
    render(<CounterApp initialRoom="recipes" />);
    await screen.findByText('Paste a link from any recipe site.');
    await waitFor(() => expect(run.mock.calls.some((c) => c[1] === 'cooking-import')).toBe(true));
    expect(screen.queryByTestId('cooking-move')).toBeNull();
  });

  it('a photo of a recipe card becomes a preview; unknown servings and time say so', async () => {
    waiting = { recipesCopied: 0, pantryCopied: 0, waiting: 0 };
    render(<CounterApp initialRoom="recipes" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Import a recipe' }));
    const file = new File([new Uint8Array([137, 80, 78, 71])], 'card.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('Photo of a recipe'), { target: { files: [file] } });
    const prev = await screen.findByTestId('import-preview');
    expect(within(prev).getByText('servings not shown · time not shown · 1 ingredients · 1 steps')).toBeInTheDocument();
    const call = run.mock.calls.find((c) => c[1] === 'recipe-import-photo')!;
    expect(String((call[2] as Rec).imageB64)).toMatch(/^data:image\/png;base64,/);
    fireEvent.click(within(prev).getByRole('button', { name: 'Save to my recipes' }));
    await waitFor(() => expect(store).toHaveLength(1));
    expect(store[0].sourceUrl).toBeUndefined();
    expect(store[0].servings).toBe(1);
  });

  it('refuses a non-picture before sending it anywhere', async () => {
    waiting = { recipesCopied: 0, pantryCopied: 0, waiting: 0 };
    render(<CounterApp initialRoom="recipes" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Import a recipe' }));
    fireEvent.change(screen.getByLabelText('Photo of a recipe'), { target: { files: [new File(['x'], 'a.txt', { type: 'text/plain' })] } });
    expect(await screen.findByRole('alert')).toHaveTextContent('That file is not a picture.');
    expect(run.mock.calls.some((c) => c[1] === 'recipe-import-photo')).toBe(false);
  });

  it('USDA estimate shows per serving, what was left out and why, and the source', async () => {
    waiting = { recipesCopied: 0, pantryCopied: 0, waiting: 0 };
    store = [{ id: 'p1', title: 'Pancakes', servings: 2, ingredients: [{ item: 'flour', qty: 200, unit: 'g' }, { item: 'eggs', qty: 2, unit: '' }] }];
    render(<CounterApp initialRoom="recipes" />);
    fireEvent.click(await screen.findByRole('button', { name: /Pancakes/ }));
    const panel = await screen.findByTestId('usda-panel');
    fireEvent.click(within(panel).getByRole('button', { name: 'Look up in USDA' }));
    expect(await within(panel).findByTestId('usda-summary')).toHaveTextContent('Per serving, from 2 of 4 ingredients (so the real figure is higher).');
    expect(within(panel).getByText('436')).toBeInTheDocument();
    expect(within(panel).getByText('14 g')).toBeInTheDocument();
    // Lens kit: every figure carries where it came from and how sure it is.
    const nums = within(panel).getAllByTestId('sourced-number');
    expect(nums).toHaveLength(4);
    expect(nums.every((x) => x.getAttribute('data-source-kind') === 'feed')).toBe(true);
    expect(within(panel).queryByTestId('sourced-refused')).toBeNull();
    expect(panel).toHaveTextContent('weighed as if they were water');
    fireEvent.click(within(panel).getByRole('button', { name: 'Show each line' }));
    const lines = within(panel).getByTestId('usda-lines');
    expect(lines).toHaveTextContent('not counted: counted, not weighed');
    expect(lines).toHaveTextContent('237 g (rough) as “Milk, whole”');
    expect(panel).toHaveTextContent('Not nutritional or dietary advice.');
    expect(within(panel).getByRole('button', { name: 'Look up again' })).toBeInTheDocument();
  });

  it('a USDA failure is said plainly', async () => {
    waiting = { recipesCopied: 0, pantryCopied: 0, waiting: 0 };
    store = [{ id: 'p1', title: 'Pancakes', servings: 2, ingredients: [{ item: 'flour', qty: 200, unit: 'g' }] }];
    render(<CounterApp initialRoom="recipes" />);
    fireEvent.click(await screen.findByRole('button', { name: /Pancakes/ }));
    const panel = await screen.findByTestId('usda-panel');
    run.mockImplementationOnce(async () => ({ data: { ok: false, error: 'usda_unavailable', message: "USDA FoodData Central didn't answer. Try again later." } }));
    fireEvent.click(within(panel).getByRole('button', { name: 'Look up in USDA' }));
    expect(await within(panel).findByRole('alert')).toHaveTextContent("USDA FoodData Central didn't answer.");
  });
});
