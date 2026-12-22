import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';

type Rec = Record<string, unknown>;
const calls: { action: string; input: Rec }[] = [];
let handlers: Record<string, (i: Rec) => unknown> = {};
const run = vi.fn(async (_d: string, action: string, input: Rec = {}) => {
  calls.push({ action, input });
  const h = handlers[action];
  if (!h) return { data: { ok: true, result: {} } };
  const out = h(input) as { __error?: string } | unknown;
  if (out && typeof out === 'object' && '__error' in (out as Rec)) return { data: { ok: false, error: 'x', message: (out as Rec).__error } };
  return { data: { ok: true, result: out } };
});
vi.mock('@/lib/api/client', () => ({ lensRun: (d: string, a: string, i: Rec) => run(d, a, i), api: {} }));

import { WeekRoom } from '@/components/food/counter/WeekRoom';
import { ListRoom, listAsText } from '@/components/food/counter/ListRoom';
import { PantryRoom as PantryRoomView } from '@/components/food/counter/PantryRoom';
import { DiaryRoom as TrackRoom } from '@/components/food/counter/DiaryRoom';
import { AllergenBar } from '@/components/food/counter/AllergenBar';
import { usePantry } from '@/components/food/counter/useKitchen';
import type { Recipe } from '@/components/food/counter/lib';

// The pantry room reads the shared pantry hook the app owns.
function PantryRoom() { const pantry = usePantry(); return <PantryRoomView pantry={pantry} />; }

const recipes = [{ id: 'a', title: 'Pancakes', servings: 4 }, { id: 'b', title: 'Soup', servings: 2 }] as Recipe[];
const weekWith = (cells: Rec[]) => ({ dates: ['2026-12-21', '2026-12-22'], cells, totalsByDay: { '2026-12-21': { calories: 640 }, '2026-12-22': { calories: 0 } } });

beforeEach(() => { calls.length = 0; handlers = {}; run.mockClear(); });

describe('Week', () => {
  it('on a phone, opens with today in view; on a desktop it does not scroll', async () => {
    const d = new Date(); const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    handlers['meal-plan-week'] = () => ({ dates: ['2020-01-01', today], cells: [], totalsByDay: {} });
    const spy = vi.fn();
    const proto = Element.prototype as unknown as { scrollIntoView?: unknown };
    const prevScroll = proto.scrollIntoView; proto.scrollIntoView = spy;
    const prevMM = window.matchMedia;
    try {
      window.matchMedia = ((q: string) => ({ matches: q.includes('860'), media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
      const { unmount } = render(<WeekRoom recipes={recipes} />);
      await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
      expect((spy.mock.contexts[0] as HTMLElement).getAttribute('data-today')).toBe('true');
      unmount(); spy.mockClear();
      window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
      render(<WeekRoom recipes={recipes} />);
      await screen.findAllByRole('region');
      await new Promise((r) => setTimeout(r, 20));
      expect(spy).not.toHaveBeenCalled();
    } finally { proto.scrollIntoView = prevScroll; window.matchMedia = prevMM; }
  });

  it('shows the recipe title and the day total from the server; picking a recipe plans that day and meal', async () => {
    let cells: Rec[] = [{ date: '2026-12-21', slot: 'Breakfast', recipeId: 'a', title: 'Pancakes', servings: 4, calories: 640, allergenHits: [] }];
    handlers['meal-plan-week'] = () => weekWith(cells);
    handlers['meal-plan-set'] = (i) => { cells = [...cells, { date: i.date, slot: i.slot, recipeId: i.recipeId, title: 'Soup', servings: i.servings, calories: 0, allergenHits: [] }]; return { cell: {}, allergenHits: [] }; };
    render(<WeekRoom recipes={recipes} />);
    const monday = () => screen.getByRole('region', { name: /21/ });
    expect(await within(await screen.findByRole('region', { name: /21/ })).findByText('Pancakes')).toBeInTheDocument();
    expect(screen.getByText('640 kcal planned')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: /Add Dinner on/ })[0]);
    const dlg = screen.getByRole('dialog');
    expect(dlg).toHaveAccessibleName(/Dinner/);
    fireEvent.change(within(dlg).getByLabelText('Recipe'), { target: { value: 'b' } });
    expect((within(dlg).getByLabelText('Servings') as HTMLInputElement).value).toBe('2');
    fireEvent.click(within(dlg).getByRole('button', { name: 'Save to the plan' }));
    await waitFor(() => expect(calls.some((c) => c.action === 'meal-plan-set' && c.input.slot === 'Dinner' && c.input.recipeId === 'b')).toBe(true));
    expect(await within(monday()).findByText('Soup')).toBeInTheDocument();
  });

  it('refuses to save without a recipe, and tells you when a recipe has your allergen', async () => {
    handlers['meal-plan-week'] = () => weekWith([{ date: '2026-12-21', slot: 'Lunch', recipeId: 'a', title: 'Pancakes', servings: 4, calories: 0, allergenHits: [{ allergen: 'peanut' }] }]);
    render(<WeekRoom recipes={recipes} />);
    expect(await screen.findByText('Contains peanut')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: /Add Breakfast on/ })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Save to the plan' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Choose a recipe first.');
  });

  it('Plan my week reports how many meals and how many recipes were left out for allergens', async () => {
    handlers['meal-plan-week'] = () => weekWith([]);
    handlers['meal-plan-auto'] = () => ({ meals: new Array(21).fill({}), skippedForAllergen: 2 });
    render(<WeekRoom recipes={recipes} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Plan my week' }));
    expect(await screen.findByRole('status')).toHaveTextContent(/^Planned 21 meals from your recipes(, from today to Sunday)?\. Left out 2 recipes with your allergens\.$/);
  });

  it('a server refusal is shown in the server\'s words', async () => {
    handlers['meal-plan-week'] = () => weekWith([]);
    handlers['meal-plan-auto'] = () => ({ __error: 'No eligible recipes for slot(s): Lunch.' });
    render(<WeekRoom recipes={recipes} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Plan my week' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No eligible recipes for slot(s): Lunch.');
  });
});

describe('List', () => {
  const item = (o: Rec) => ({ key: 'k', name: 'x', qty: 1, unit: '', text: '', status: 'buy', pantryNote: '', got: false, from: [], ...o });
  it('groups by aisle, keeps "a pinch" as text, marks pantry items, ticks move to Got it', async () => {
    let milkGot = false;
    handlers['shopping-list-grouped'] = () => ({ totalItems: 3, totalToBuy: 2, alreadyHave: 1, meals: 1, byAisle: [
      { aisle: 'Dairy and eggs', items: [item({ key: 'milk|cup', name: 'milk', qty: 1.5, unit: 'cup', got: milkGot })] },
      { aisle: 'Spices', items: [item({ key: 'salt|text', name: 'salt', qty: null, text: 'a pinch of salt' })] },
      { aisle: 'Pantry', items: [item({ key: 'flour|cup', name: 'flour', qty: 2, unit: 'cup', status: 'have' })] },
    ] });
    handlers['shopping-tick'] = (i) => { milkGot = i.got as boolean; return {}; };
    render(<ListRoom />);
    expect(await screen.findByText('1½ cup milk')).toBeInTheDocument();
    expect(screen.getByText('a pinch of salt')).toBeInTheDocument();
    expect(screen.getByText('In pantry')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('checkbox')[0]);
    const got = await screen.findByRole('region', { name: 'Got it' });
    expect(within(got).getByText('1½ cup milk')).toBeInTheDocument();
  });

  it('Make the list says how many items, how many to buy and how many you have', async () => {
    handlers['shopping-list-grouped'] = () => ({ totalItems: 5, totalToBuy: 3, alreadyHave: 2, meals: 2, byAisle: [] });
    render(<ListRoom />);
    fireEvent.click(await screen.findByRole('button', { name: 'Make the list from my plan' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Made a list of 5 items: 3 to buy, 2 you already have.');
  });

  it('an expired pantry item is flagged replace', async () => {
    handlers['shopping-list-grouped'] = () => ({ totalItems: 1, totalToBuy: 1, alreadyHave: 0, meals: 1, byAisle: [{ aisle: 'Dairy and eggs', items: [item({ key: 'm', name: 'milk', status: 'replace' })] }] });
    render(<ListRoom />);
    expect(await screen.findByText('Replace, past its date')).toBeInTheDocument();
  });
});

describe('Pantry', () => {
  it('flags use soon and expired, and adding sends the dates', async () => {
    handlers['pantry-list'] = () => ({ items: [
      { id: '1', itemName: 'milk', qty: 1, unit: 'cup', location: 'fridge', purchaseDate: '2026-12-01', expirationDate: '2026-12-20', state: 'soon' },
      { id: '2', itemName: 'yogurt', qty: 1, unit: 'tub', location: 'fridge', purchaseDate: '2026-11-01', expirationDate: '2026-11-10', state: 'expired' },
      { id: '3', itemName: 'rice', qty: 2, unit: 'kg', location: 'pantry', purchaseDate: '2026-12-01', expirationDate: null, state: 'ok' },
    ] });
    render(<PantryRoom />);
    expect(await screen.findByText('Use soon')).toBeInTheDocument();
    expect(screen.getByText('Past its date, replace')).toBeInTheDocument();
    const names = screen.getAllByRole('listitem').map((li) => li.textContent);
    expect(names[0]).toContain('yogurt'); // expired first
    fireEvent.change(screen.getByLabelText('Add to pantry'), { target: { value: 'flour' } });
    fireEvent.change(screen.getByLabelText('Use by'), { target: { value: '2027-01-05' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(calls.some((c) => c.action === 'pantry-add' && c.input.itemName === 'flour' && c.input.expirationDate === '2027-01-05')).toBe(true));
  });

  it('adding with no name says what is missing', async () => {
    handlers['pantry-list'] = () => ({ items: [] });
    render(<PantryRoom />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Say what you are adding.');
  });
});

describe('Diary', () => {
  it('a goal under the floor shows the server\'s refusal', async () => {
    handlers['nutrition-day-summary'] = () => ({ entries: [], totals: { calories: 0, protein_g: 0, carbs_g: 0, fat_g: 0 }, goal: null });
    handlers['nutrition-goal-set'] = () => ({ __error: 'A goal under 1000 calories a day is not something this app will set.' });
    render(<TrackRoom />);
    fireEvent.change(await screen.findByLabelText('Daily calorie goal'), { target: { value: '600' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set goal' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('under 1000');
  });

  it('barcode lookup shows the basis and a portion picker scales what is logged', async () => {
    handlers['nutrition-day-summary'] = () => ({ entries: [], totals: { calories: 0, protein_g: 0, carbs_g: 0, fat_g: 0 }, goal: null });
    handlers['barcode-lookup'] = () => ({ found: true, name: 'Bar', brand: 'Co', servingSize: '40 g', basis: 'serving', nutrition: { calories: 200, protein_g: 4, carbs_g: 30, fat_g: 7 } });
    render(<TrackRoom />);
    fireEvent.change(await screen.findByLabelText('Barcode number'), { target: { value: '123456789' } });
    fireEvent.click(screen.getByRole('button', { name: 'Look it up' }));
    const p = await screen.findByTestId('product');
    expect(p).toHaveTextContent('200 kcal per serving (40 g)');
    fireEvent.change(within(p).getByLabelText(/How many servings/), { target: { value: '2' } });
    fireEvent.click(within(p).getByRole('button', { name: /Add to today \(400 kcal\)/ }));
    await waitFor(() => expect(calls.some((c) => c.action === 'nutrition-log' && c.input.portions === 2 && c.input.calories === 200)).toBe(true));
  });

  it('the diary lists today\'s entries; editing portions and deleting call the server', async () => {
    handlers['nutrition-day-summary'] = () => ({ entries: [{ id: 'e1', dish: 'Toast', portions: 1, calories: 90, source: 'manual', macros: null }], totals: { calories: 90, protein_g: 0, carbs_g: 0, fat_g: 0 }, goal: { calories: 2000 } });
    render(<TrackRoom />);
    const input = await screen.findByLabelText('Portions of Toast');
    fireEvent.change(input, { target: { value: '2' } }); fireEvent.blur(input);
    await waitFor(() => expect(calls.some((c) => c.action === 'nutrition-entry-update' && c.input.portions === 2)).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: 'Delete Toast' }));
    await waitFor(() => expect(calls.some((c) => c.action === 'nutrition-entry-delete' && c.input.id === 'e1')).toBe(true));
  });
});

describe('Allergens', () => {
  it('toggling an allergen saves the list', async () => {
    const save = vi.fn();
    render(<AllergenBar a={{ allergens: [], known: ['peanut', 'egg'], flags: {}, error: '', save, refresh: async () => {} }} />);
    fireEvent.click(screen.getByRole('button', { name: /Allergens in my home: none set/ }));
    fireEvent.click(screen.getByLabelText('peanut'));
    expect(save).toHaveBeenCalledWith(['peanut']);
  });
});

describe('Refusals that arrive as a code only', () => {
  it('the calorie floor still reads as a sentence', async () => {
    // Answered through the normal handler map (not run.mockImplementation, which outlived this
    // test and fed its fake to every later test in the file): the refusal carries only a code.
    handlers['nutrition-day-summary'] = () => ({ entries: [], totals: { calories: 0, protein_g: 0, carbs_g: 0, fat_g: 0 }, goal: null });
    const plain = run.getMockImplementation();
    run.mockImplementation(async (d: string, action: string, input: Rec = {}) => (action === 'nutrition-goal-set'
      ? { data: { ok: false, error: 'calorie_goal_too_low', message: null, result: null } }
      : plain!(d, action, input)) as never);
    try {
      render(<TrackRoom />);
      fireEvent.change(await screen.findByLabelText('Daily calorie goal'), { target: { value: '600' } });
      fireEvent.click(screen.getByRole('button', { name: 'Set goal' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('a doctor or dietitian should set that number');
    } finally { run.mockImplementation(plain!); }
  });
});

describe('List sharing', () => {
  it('a shared copy is plain text by aisle, without ticked items or what you already have', () => {
    const item = (o: Rec) => ({ key: 'k', name: 'x', qty: 1, unit: '', text: '', status: 'buy', pantryNote: '', got: false, from: [], ...o });
    const text = listAsText({ totalItems: 4, totalToBuy: 3, alreadyHave: 1, meals: 1, byAisle: [
      { aisle: 'Produce', items: [item({ name: 'carrot', qty: 3 }), item({ name: 'onion', got: true })] },
      { aisle: 'Pantry', items: [item({ name: 'flour', qty: 2, unit: 'cup', status: 'have' })] },
      { aisle: 'Dairy and eggs', items: [item({ name: 'milk', qty: 1.5, unit: 'cup', status: 'replace' })] },
    ] } as never);
    expect(text).toBe('PRODUCE\n- 3 carrot\n\nDAIRY AND EGGS\n- 1½ cup milk (replace)');
  });

  const one = (o: Rec = {}) => ({ totalItems: 1, totalToBuy: 1, alreadyHave: 0, meals: 1, byAisle: [{ aisle: 'Produce', items: [{ key: 'carrot|', name: 'carrot', qty: 3, unit: '', text: '', status: 'buy', pantryNote: '', got: false, from: [] }] }], ...o });

  it('shares with a username and lists who has it; Remove stops sharing', async () => {
    let members: Rec[] = [];
    handlers['shopping-share-status'] = () => ({ members, sharedWithMe: [] });
    handlers['shopping-list-grouped'] = () => one();
    handlers['shopping-share-add'] = (i) => { members = [{ userId: 'u2', username: String(i.username) }]; return { members }; };
    handlers['shopping-share-remove'] = () => { members = []; return { members }; };
    render(<ListRoom />);
    fireEvent.change(await screen.findByLabelText('Their Concord username'), { target: { value: 'sam' } });
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    expect(within(await screen.findByRole('list', { name: 'People on this list' })).getByText('sam')).toBeInTheDocument();
    expect(calls.find((c) => c.action === 'shopping-share-add')?.input).toEqual({ username: 'sam' });
    fireEvent.click(screen.getByRole('button', { name: 'Stop sharing with sam' }));
    await waitFor(() => expect(screen.queryByRole('list', { name: 'People on this list' })).toBeNull());
    expect(calls.find((c) => c.action === 'shopping-share-remove')?.input).toEqual({ userId: 'u2' });
  });

  it('a refusal shows the server sentence', async () => {
    handlers['shopping-share-status'] = () => ({ members: [], sharedWithMe: [] });
    handlers['shopping-list-grouped'] = () => one();
    handlers['shopping-share-add'] = () => ({ __error: 'No Concord account is called zed.' });
    render(<ListRoom />);
    fireEvent.change(await screen.findByLabelText('Their Concord username'), { target: { value: 'zed' } });
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No Concord account is called zed.');
  });

  it("opening a list shared with me reads and ticks the owner's list, and I can leave it", async () => {
    let shared = [{ ownerId: 'o1', ownerName: 'alex' }];
    handlers['shopping-share-status'] = () => ({ members: [], sharedWithMe: shared });
    handlers['shopping-list-grouped'] = (i) => (i.ownerId === 'o1' ? one({ ownerId: 'o1', ownerName: 'alex' }) : one({ totalItems: 0, byAisle: [] }));
    handlers['shopping-share-remove'] = () => { shared = []; return { members: [], left: true }; };
    render(<ListRoom />);
    fireEvent.click(await screen.findByRole('button', { name: 'alex' }));
    expect(await screen.findByRole('heading', { name: "alex's shopping" })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Make the list from my plan' })).toBeNull();
    fireEvent.click(await screen.findByRole('checkbox'));
    await waitFor(() => expect(calls.find((c) => c.action === 'shopping-tick')?.input).toEqual({ key: 'carrot|', got: true, ownerId: 'o1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Leave this list' }));
    expect(await screen.findByRole('heading', { name: 'Shopping' })).toBeInTheDocument();
    expect(calls.find((c) => c.action === 'shopping-share-remove')?.input).toEqual({ ownerId: 'o1' });
  });

  it('a shared list refreshes every 15 seconds while visible; an unshared one is not polled', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      handlers['shopping-share-status'] = () => ({ members: [], sharedWithMe: [] });
      handlers['shopping-list-grouped'] = () => one();
      const { unmount } = render(<ListRoom />);
      await screen.findByText('3 carrot');
      const n0 = calls.filter((c) => c.action === 'shopping-list-grouped').length;
      await vi.advanceTimersByTimeAsync(31_000);
      expect(calls.filter((c) => c.action === 'shopping-list-grouped').length).toBe(n0);
      unmount(); calls.length = 0;
      handlers['shopping-share-status'] = () => ({ members: [{ userId: 'u2', username: 'sam' }], sharedWithMe: [] });
      render(<ListRoom />);
      await screen.findByText('3 carrot');
      await screen.findByText('sam');
      const n1 = calls.filter((c) => c.action === 'shopping-list-grouped').length;
      await vi.advanceTimersByTimeAsync(31_000);
      expect(calls.filter((c) => c.action === 'shopping-list-grouped').length).toBe(n1 + 2);
    } finally { vi.useRealTimers(); }
  });
});
