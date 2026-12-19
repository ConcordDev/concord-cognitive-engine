import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';

type Rec = Record<string, unknown>;
let store: Rec[] = [];
const run = vi.fn(async (_d: string, action: string, input: Rec = {}) => {
  if (action === 'recipe-list') return { data: { ok: true, result: { recipes: store.map((r) => ({ avgRating: 0, ratingCount: 0, cookCount: 0, lastCookedAt: null, photoCount: 0, tags: [], notes: '', prepMin: 0, cookMin: 0, sourceUrl: '', sourceDomain: '', steps: [], ingredients: [], slot: '', calories: 0, protein: 0, carbs: 0, fat: 0, ...r })) } } };
  if (action === 'recipe-add') { const r = { id: `r${store.length + 1}`, ...input, servings: input.servings || 1, sourceDomain: input.sourceUrl ? 'allrecipes.com' : '' }; store.push(r); return { data: { ok: true, result: { recipe: r } } }; }
  if (action === 'recipe-update') { store = store.map((r) => (r.id === input.id ? { ...r, ...input } : r)); return { data: { ok: true, result: { recipe: store[0] } } }; }
  if (action === 'recipe-delete') { store = store.filter((r) => r.id !== input.id); return { data: { ok: true, result: {} } }; }
  if (action === 'recipe-cooked') { store = store.map((r) => (r.id === input.recipeId ? { ...r, cookCount: 1, lastCookedAt: '2026-12-19T10:00:00Z' } : r)); return { data: { ok: true, result: {} } }; }
  if (action === 'recipe-import-url') return { data: { ok: true, result: { recipe: { title: 'Pancakes', servings: 8, totalTimeMin: 25, sourceUrl: 'https://www.allrecipes.com/p', ingredients: [{ qty: 2, unit: 'cup', item: 'flour' }, { qty: 0, unit: '', item: 'a pinch of salt' }], steps: [{ order: 1, instruction: 'Whisk.' }, { order: 2, instruction: 'Cook 2 minutes each side.' }] } } } };
  if (action === 'recipe-rate') { store = store.map((r) => (r.id === input.recipeId ? { ...r, avgRating: input.rating, ratingCount: 1 } : r)); return { data: { ok: true, result: {} } }; }
  if (action === 'meal-plan-set') return { data: { ok: true, result: { cell: {}, allergenHits: action === 'meal-plan-set' && input.recipeId === 'nut' ? [{ allergen: 'peanut' }] : [] } } };
  const empty: Record<string, Rec> = {
    'household-allergens-get': { allergens: [], known: ['peanut'] }, 'allergen-check': { flagged: [] },
    'pantry-list': { items: [] }, 'pantry-match': { matches: [] }, 'recipe-photo-list': { photos: [] },
    'meal-plan-week': { startDate: '2026-12-14', dates: [], cells: [], totalsByDay: {} }, 'recipe-cook-history': { history: [] },
    'shopping-list-grouped': { byAisle: [], totalItems: 0, totalToBuy: 0, alreadyHave: 0, meals: 0 },
  };
  if (empty[action]) return { data: { ok: true, result: empty[action] } };
  return { data: { ok: false, error: 'unknown' } };
});
vi.mock('@/lib/api/client', () => ({ lensRun: (d: string, a: string, i: Rec) => run(d, a, i), api: {} }));

import { CounterApp } from '@/components/food/counter/CounterApp';

beforeEach(() => { store = []; run.mockClear(); });

describe('Food — one recipe box with steps (the Counter)', () => {
  it('an empty box says what to do and offers starter recipes with real steps', async () => {
    render(<CounterApp initialRoom="recipes" />);
    expect(await screen.findByText('Paste a link from any recipe site.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add three starter recipes' }));
    await waitFor(() => expect(store).toHaveLength(3));
    expect(store.every((r) => (r.steps as string[]).length >= 3)).toBe(true);
    expect(store.map((r) => r.title)).toContain('Two-egg omelette');
  });

  it('the empty box offers the pantry as a second way in', async () => {
    render(<CounterApp initialRoom="recipes" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add what is in my pantry' }));
    expect(await screen.findByLabelText('Add to pantry')).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { name: 'Pantry' }).length).toBeGreaterThan(0);
  });

  it('import: preview shows ingredients and steps; saving puts it in the box with its steps', async () => {
    render(<CounterApp initialRoom="recipes" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Import a recipe' }));
    fireEvent.change(screen.getByLabelText('Recipe link'), { target: { value: 'https://www.allrecipes.com/p' } });
    fireEvent.click(screen.getByRole('button', { name: 'Read the page' }));
    const prev = await screen.findByTestId('import-preview');
    expect(within(prev).getByText('Whisk.')).toBeInTheDocument();
    expect(within(prev).getByText('2 cup flour')).toBeInTheDocument();
    fireEvent.click(within(prev).getByRole('button', { name: 'Save to my recipes' }));
    await waitFor(() => expect(store).toHaveLength(1));
    expect((store[0].steps as string[])).toEqual(['Whisk.', 'Cook 2 minutes each side.']);
    expect(await screen.findByRole('heading', { name: 'Pancakes' })).toBeInTheDocument();
    expect(screen.getByText('Clipped from', { exact: false })).toBeInTheDocument();
    expect(screen.getByText('Cook 2 minutes each side.')).toBeInTheDocument();
  });

  it('a blocked import says so and offers typing it in', async () => {
    render(<CounterApp initialRoom="recipes" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Import a recipe' }));
    run.mockImplementationOnce(async () => ({ data: { ok: false, error: 'HTTP 403' } }));
    fireEvent.change(screen.getByLabelText('Recipe link'), { target: { value: 'https://x.test' } });
    fireEvent.click(screen.getByRole('button', { name: 'Read the page' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/type the recipe in yourself/);
  });

  it('new recipe form needs a name, then saves ingredients and steps', async () => {
    render(<CounterApp initialRoom="recipes" />);
    fireEvent.click(await screen.findByRole('button', { name: 'New recipe' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save recipe' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Give the recipe a name.');
    fireEvent.change(screen.getByLabelText('Recipe name'), { target: { value: 'Soup' } });
    fireEvent.change(screen.getByLabelText(/Ingredients, one per line/), { target: { value: '2 cups stock\na pinch of salt' } });
    fireEvent.change(screen.getByLabelText(/Steps, one per line/), { target: { value: 'Heat the stock.\nSimmer 10 minutes.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save recipe' }));
    await waitFor(() => expect(store).toHaveLength(1));
    expect(store[0].steps).toEqual(['Heat the stock.', 'Simmer 10 minutes.']);
    expect((store[0].ingredients as Rec[])[0]).toMatchObject({ qty: 2, unit: 'cup', item: 'stock' });
    expect((store[0].ingredients as Rec[])[1]).toMatchObject({ qty: null });
  });

  it('a card opens a read view first; scaling 4 → 6 changes every line; editing is a button', async () => {
    store = [{ id: 'a', title: 'Cake', servings: 4, ingredients: [{ item: 'flour', qty: 2, unit: 'cup' }, { item: 'a pinch of salt', qty: null, unit: '', raw: 'a pinch of salt' }], steps: ['Mix.'] }];
    render(<CounterApp initialRoom="recipes" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open Cake' }));
    expect(await screen.findByRole('heading', { name: 'Cake' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.change(screen.getByLabelText('Servings to cook'), { target: { value: '6' } });
    expect(screen.getByText('3 cup flour')).toBeInTheDocument();
    expect(screen.getByText('a pinch of salt')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('cooking it adds a dated stamp to the card', async () => {
    store = [{ id: 'a', title: 'Cake', servings: 4, ingredients: [], steps: ['Mix.'] }];
    render(<CounterApp initialRoom="recipes" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open Cake' }));
    expect(screen.queryByTestId('cooked-stamp')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'I cooked this' }));
    expect(await screen.findByTestId('cooked-stamp')).toHaveTextContent('1×');
  });

  it('search finds by name or ingredient', async () => {
    store = [{ id: 'a', title: 'Cake', servings: 4, ingredients: [{ item: 'flour', qty: 1, unit: 'cup' }], steps: [] }, { id: 'b', title: 'Soup', servings: 2, ingredients: [{ item: 'stock', qty: 1, unit: 'cup' }], steps: [] }];
    render(<CounterApp initialRoom="recipes" />);
    await screen.findByRole('button', { name: 'Open Cake' });
    fireEvent.change(screen.getByLabelText('Search recipes'), { target: { value: 'stock' } });
    expect(screen.queryByRole('button', { name: 'Open Cake' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Open Soup' })).toBeInTheDocument();
  });

  it('delete asks first', async () => {
    store = [{ id: 'a', title: 'Cake', servings: 4, ingredients: [], steps: [] }];
    render(<CounterApp initialRoom="recipes" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open Cake' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(store).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Yes, delete' }));
    await waitFor(() => expect(store).toHaveLength(0));
  });

  it('a recipe page rates on the server and shows the new rating', async () => {
    store = [{ id: 'a', title: 'Cake', servings: 4, ingredients: [], steps: ['Mix.'] }];
    render(<CounterApp initialRoom="recipes" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open Cake' }));
    fireEvent.click(screen.getByRole('button', { name: 'Rate 4 of 5' }));
    await waitFor(() => expect(run.mock.calls.some((c) => c[1] === 'recipe-rate' && (c[2] as Rec).rating === 4)).toBe(true));
    expect(await screen.findByRole('button', { name: 'Rate 4 of 5', pressed: true })).toBeInTheDocument();
  });

  it('Add to week plans the recipe for the chosen day and meal', async () => {
    store = [{ id: 'a', title: 'Cake', servings: 4, slot: 'Dinner', ingredients: [], steps: ['Mix.'] }];
    render(<CounterApp initialRoom="recipes" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open Cake' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add to week' }));
    const dlg = screen.getByRole('dialog');
    fireEvent.change(within(dlg).getByLabelText('Day'), { target: { value: '2026-12-24' } });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Put it on the plan' }));
    await waitFor(() => expect(run.mock.calls.some((c) => c[1] === 'meal-plan-set' && (c[2] as Rec).date === '2026-12-24' && (c[2] as Rec).slot === 'Dinner' && (c[2] as Rec).recipeId === 'a')).toBe(true));
    expect(await screen.findByRole('status')).toHaveTextContent(/On the plan for dinner/);
  });

  it('collections filter the plates, and sorting by cooked most puts the favourite first', async () => {
    store = [
      { id: 'a', title: 'Apple pie', servings: 4, tags: ['baking'], cookCount: 1, ingredients: [], steps: [] },
      { id: 'b', title: 'Bean chili', servings: 4, tags: ['weeknight'], cookCount: 5, ingredients: [], steps: [] },
    ];
    render(<CounterApp initialRoom="recipes" />);
    await screen.findByRole('button', { name: 'Open Apple pie' });
    fireEvent.change(screen.getByLabelText('Sort'), { target: { value: 'cooked' } });
    const opens = () => screen.getAllByRole('button', { name: /^Open / }).map((b) => b.getAttribute('aria-label'));
    expect(opens()).toEqual(['Open Bean chili', 'Open Apple pie']);
    fireEvent.click(screen.getByRole('button', { name: '#baking' }));
    expect(opens()).toEqual(['Open Apple pie']);
  });
});
