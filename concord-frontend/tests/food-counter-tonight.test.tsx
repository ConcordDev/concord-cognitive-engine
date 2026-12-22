import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';

type Rec = Record<string, unknown>;
let handlers: Record<string, (i: Rec) => unknown> = {};
const run = vi.fn(async (_d: string, action: string, input: Rec = {}) => {
  const h = handlers[action];
  return { data: { ok: true, result: h ? h(input) : {} } };
});
vi.mock('@/lib/api/client', () => ({ lensRun: (d: string, a: string, i: Rec) => run(d, a, i), api: {} }));

import { CounterApp } from '@/components/food/counter/CounterApp';

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const today = iso(new Date());
const recipe = (o: Rec) => ({ servings: 4, slot: '', prepMin: 10, cookMin: 20, notes: '', tags: [], steps: ['Boil.'], sourceUrl: '', sourceDomain: '', calories: 0, protein: 0, carbs: 0, fat: 0, avgRating: 0, ratingCount: 0, cookCount: 0, lastCookedAt: null, photoCount: 0, ingredients: [{ item: 'pasta', qty: 1, unit: 'lb' }], ...o });

beforeEach(() => {
  run.mockClear();
  handlers = {
    'household-allergens-get': () => ({ allergens: [], known: [] }), 'allergen-check': () => ({ flagged: [] }),
    'recipe-photo-list': () => ({ photos: [] }), 'recipe-cook-history': () => ({ history: [] }),
    'shopping-list-grouped': () => ({ byAisle: [], totalItems: 3, totalToBuy: 2, alreadyHave: 1, meals: 1 }),
    'pantry-list': () => ({ items: [] }), 'pantry-match': () => ({ matches: [] }),
  };
});

describe('Tonight', () => {
  it('a new kitchen opens on a first-run plate with the two ways in, and no calorie goal is asked for', async () => {
    handlers['recipe-list'] = () => ({ recipes: [] });
    handlers['meal-plan-week'] = () => ({ startDate: today, dates: [], cells: [], totalsByDay: {} });
    render(<CounterApp />);
    expect(await screen.findByRole('heading', { name: /Paste a recipe link, or start from what is in your kitchen/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Import a recipe' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add what is in my pantry' })).toBeInTheDocument();
    expect(screen.getByText(/No calorie goal is set, and none is asked for/)).toBeInTheDocument();
  });

  it('shows tonight\'s planned dinner with Start cooking, and how many things are on the list', async () => {
    handlers['recipe-list'] = () => ({ recipes: [recipe({ id: 'p', title: 'Pasta night' })] });
    handlers['meal-plan-week'] = () => ({ startDate: today, dates: [today], cells: [{ date: today, slot: 'Dinner', recipeId: 'p', title: 'Pasta night', servings: 2, calories: 0, allergenHits: [] }], totalsByDay: {} });
    render(<CounterApp />);
    const tonight = await screen.findByRole('region', { name: 'Tonight' });
    expect(await within(tonight).findByRole('heading', { name: 'Pasta night' })).toBeInTheDocument();
    expect(within(tonight).getByText('2 servings')).toBeInTheDocument();
    expect(within(tonight).getByRole('button', { name: 'Start cooking' })).toBeInTheDocument();
    expect(await screen.findByText(/to buy for this week/)).toHaveTextContent('2 things to buy');
    fireEvent.click(within(tonight).getByRole('button', { name: 'Start cooking' }));
    expect(screen.getByRole('dialog', { name: 'Cooking Pasta night' })).toBeInTheDocument();
  });

  it('with nothing planned, suggests what the pantry can make, from the server\'s match', async () => {
    handlers['recipe-list'] = () => ({ recipes: [recipe({ id: 'o', title: 'Omelette' })] });
    handlers['meal-plan-week'] = () => ({ startDate: today, dates: [today], cells: [], totalsByDay: {} });
    handlers['pantry-list'] = () => ({ items: [{ id: '1', itemName: 'eggs', qty: 6, unit: '', location: 'fridge', purchaseDate: today, expirationDate: today, state: 'soon' }] });
    handlers['pantry-match'] = () => ({ matches: [{ recipeId: 'o', title: 'Omelette', total: 2, have: ['eggs'], missing: ['butter'], expired: [], useSoon: ['eggs'], matchPct: 50 }] });
    render(<CounterApp />);
    expect(await screen.findByRole('heading', { name: 'Nothing planned yet.' })).toBeInTheDocument();
    expect(await screen.findByRole('meter', { name: 'You have 1 of 2 ingredients' })).toHaveAttribute('aria-valuenow', '50');
    expect(screen.getByText(/Missing butter · uses up eggs/)).toBeInTheDocument();
    const soon = screen.getByRole('region', { name: 'Use soon' });
    expect(within(soon).getByText(/eggs/)).toBeInTheDocument();
  });

  it('keys 1 to 6 move between rooms, and typing in a field does not', async () => {
    handlers['recipe-list'] = () => ({ recipes: [recipe({ id: 'o', title: 'Omelette' })] });
    handlers['meal-plan-week'] = () => ({ startDate: today, dates: [], cells: [], totalsByDay: {} });
    render(<CounterApp />);
    await screen.findByRole('heading', { name: 'Nothing planned yet.' });
    fireEvent.keyDown(window, { key: '2' });
    const search = await screen.findByLabelText('Search recipes');
    fireEvent.keyDown(search, { key: '5' });
    expect(screen.getByLabelText('Search recipes')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: '5' });
    expect(await screen.findByLabelText('Add to pantry')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Pantry/ }).some((b) => b.getAttribute('aria-current') === 'page')).toBe(true);
  });
});
