import { test, expect, type Page, type Route } from '@playwright/test';
import { mockAuthSuccess, corsFulfill } from './_helpers';

/**
 * The Counter (Food) in a real browser: the rooms, a recipe from import to Cook Mode, the
 * pantry's recall board, the shared shopping list, and every room at a 390px phone width.
 *
 * The food.* actions are answered by a small in-memory kitchen (below) so the run is the same
 * every time; what this covers that the vitest suites can't is real layout (nothing wider than
 * the phone, the room tiles and tab bar), routing (/lenses/cooking lands here) and hydration.
 * The server side of every action has its own node tests (server/tests/food-*.test.js).
 */

type Rec = Record<string, unknown>;

function kitchen() {
  const recipes: Rec[] = [];
  const pantry: Rec[] = [{ id: 'p1', itemName: 'peanut butter', qty: 1, unit: 'jar', location: 'pantry', purchaseDate: '2026-12-01', expirationDate: null, state: 'ok' }];
  const base = { avgRating: 0, ratingCount: 0, cookCount: 0, lastCookedAt: null, photoCount: 0, tags: [], notes: '', prepMin: 0, cookMin: 0, sourceUrl: '', sourceDomain: '', slot: '', calories: 0, protein: 0, carbs: 0, fat: 0 };
  const answer = (name: string, input: Rec): Rec => {
    switch (name) {
      case 'recipe-list': return { ok: true, result: { recipes: recipes.map((r) => ({ ...base, ...r })) } };
      case 'recipe-add': { const r = { id: `r${recipes.length + 1}`, ...input, servings: input.servings || 1 }; recipes.push(r); return { ok: true, result: { recipe: r } }; }
      case 'recipe-import-url': return { ok: true, result: { source: 'jsonld', recipe: { title: 'Lemon pancakes', servings: 4, totalTimeMin: 20, sourceUrl: String(input.url), ingredients: [{ qty: 200, unit: 'g', item: 'flour' }, { qty: 1, unit: 'cup', item: 'milk' }, { qty: 2, unit: '', item: 'eggs' }], steps: [{ order: 1, instruction: 'Whisk the flour, milk and eggs.' }, { order: 2, instruction: 'Cook in a hot pan for 2 minutes each side.' }] } } };
      case 'pantry-list': return { ok: true, result: { items: pantry } };
      case 'pantry-match': return { ok: true, result: { matches: [] } };
      case 'food-recalls': return { ok: true, result: { source: 'U.S. FDA (openFDA food enforcement reports)', fetchedAt: '2026-12-19T09:00:00Z', recalls: [
        { id: 'F-1', product: 'Organic Peanut Butter, 16 oz jars', reason: 'Possible Salmonella', firm: 'Acme Foods', classification: 'Class I', status: 'Ongoing', distribution: 'Nationwide', reportDate: '2026-12-10', pantryHits: ['peanut butter'] },
      ] } };
      case 'household-allergens-get': return { ok: true, result: { allergens: [], known: ['peanut', 'milk'] } };
      case 'allergen-check': return { ok: true, result: { flagged: [] } };
      case 'recipe-photo-list': return { ok: true, result: { photos: [] } };
      case 'recipe-cook-history': return { ok: true, result: { history: [] } };
      case 'meal-plan-week': return { ok: true, result: { startDate: String(input.startDate || ''), dates: [], cells: [], totalsByDay: {} } };
      case 'shopping-list-grouped': return { ok: true, result: { byAisle: [], totalItems: 0, totalToBuy: 0, alreadyHave: 0, toCheck: 0, meals: 0 } };
      case 'shopping-share-status': return { ok: true, result: { members: [], sharedWithMe: [] } };
      case 'cooking-import': return { ok: true, result: { recipesCopied: 0, pantryCopied: 0, recipesSkipped: 0, pantrySkipped: 0, waiting: 0, dryRun: !!input.dryRun } };
      case 'food-log-list': case 'diary-day': return { ok: true, result: { entries: [], totals: {} } };
      default: return { ok: false, error: `not in the test kitchen: ${name}` };
    }
  };
  return { recipes, answer };
}

async function openCounter(page: Page, path = '/lenses/food') {
  const k = kitchen();
  // No backend runs behind this test: answer the shell's own probes (registered first, so the
  // specific mocks below win) so the platform's "Backend Unreachable" pill doesn't sit on the
  // phone tab bar. With a live server it does not appear.
  await page.route('**/api/**', (route) => corsFulfill(route, { status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) }));
  await mockAuthSuccess(page, { username: 'cook' });
  await page.route('**/api/status', (route) => corsFulfill(route, { status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) }));
  await page.route('**/api/lens/run', async (route: Route) => {
    if (route.request().method() === 'OPTIONS') return corsFulfill(route, { status: 204 });
    const body = (route.request().postDataJSON() || {}) as Rec;
    if (body.domain !== 'food') return corsFulfill(route, { status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, result: {} }) });
    const name = String(body.name || body.action || '');
    return corsFulfill(route, { status: 200, contentType: 'application/json', body: JSON.stringify(k.answer(name, (body.input || {}) as Rec)) });
  });
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1, name: 'Tonight' })).toBeVisible({ timeout: 30_000 });
  return k;
}

async function noWiderThanScreen(page: Page) {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(over).toBeLessThanOrEqual(1);
}

test.describe('Food — the Counter', () => {
  test('a recipe from a link to Cook Mode, step by step', async ({ page }) => {
    test.setTimeout(120_000);
    const k = await openCounter(page);
    await page.getByRole('button', { name: /Recipes/ }).first().click();
    await page.getByRole('button', { name: 'Import a recipe' }).first().click();
    await page.getByLabel('Recipe link').fill('https://example.org/lemon-pancakes');
    await page.getByRole('button', { name: 'Read the page' }).click();
    const preview = page.getByTestId('import-preview');
    await expect(preview.getByText('Whisk the flour, milk and eggs.')).toBeVisible();
    await preview.getByRole('button', { name: 'Save to my recipes' }).click();
    await expect(page.getByRole('heading', { name: 'Lemon pancakes' })).toBeVisible();
    expect(k.recipes).toHaveLength(1);

    await page.getByRole('button', { name: 'Start cooking' }).click();
    const cook = page.locator('[role=dialog][aria-label^=Cooking]');
    await expect(cook).toBeVisible();
    await expect(cook.getByText('Step 1 of 2')).toBeVisible();
    await expect(cook.getByText('Coming up')).toBeVisible();
    await cook.getByRole('button', { name: 'Next', exact: true }).click();
    await expect(cook.getByText('Step 2 of 2')).toBeVisible();
    await expect(cook.getByText('Coming up')).toHaveCount(0);
  });

  test('the pantry warns about a recall that names something you have', async ({ page }) => {
    await openCounter(page);
    await page.getByRole('button', { name: /Pantry/ }).first().click();
    const board = page.getByTestId('recall-board');
    await expect(board.getByTestId('recall-hits')).toHaveText(/1 recall names something in your pantry/);
    await expect(board).toContainText('Mentions your peanut butter.');
    await expect(board).toContainText('a match is not proof yours is affected');
  });

  test('the old Cooking address opens Food', async ({ page }) => {
    await openCounter(page, '/lenses/cooking');
    await expect(page).toHaveURL(/\/lenses\/food/);
  });

  test('every room fits a 390px phone', async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 390, height: 844 });
    await openCounter(page);
    for (const room of ['Tonight', 'Recipes', 'Week', 'List', 'Pantry', 'Diary']) {
      await page.getByRole('navigation', { name: 'Kitchen rooms (phone)' }).getByRole('button', { name: new RegExp(room) }).click();
      await expect(page.getByRole('heading', { level: 1, name: room })).toBeVisible();
      await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
      await noWiderThanScreen(page);
    }
  });
});
