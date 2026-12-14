import { test, expect } from '@playwright/test';
import { blockUnmockedApi, corsFulfill, mockAuthSuccess } from './_helpers';
import { binderCard, mockBinder } from './_binder';

/**
 * The DTUs lens is the Binder. New card opens the create dialog and the new
 * card lands in the pockets. Delete is a two-step confirm on the open card,
 * sends DELETE, and the card stays gone after reload. Someone else's card
 * offers no delete. A refused delete says so and leaves the card.
 */
test.describe('Binder create and delete', () => {
  test.beforeEach(async ({ page }) => {
    await blockUnmockedApi(page);
    await mockAuthSuccess(page);
    await page.addInitScript(() => {
      try { localStorage.setItem('concord:first-run-tour:dtus', '1'); } catch { /* private mode */ }
    });
  });

  test('New card creates a card and Delete removes it across reload', async ({ page }) => {
    const cards: Array<ReturnType<typeof binderCard>> = [];
    await mockBinder(page, cards);
    await page.route('**/api/dtus', async (route) => {
      if (route.request().method() === 'OPTIONS') return corsFulfill(route, { status: 204 });
      if (route.request().method() !== 'POST') return route.fallback();
      const body = route.request().postDataJSON() as { title?: string };
      cards.push(binderCard('dtu-e2e-1', body.title || 'Untitled', true));
      return corsFulfill(route, { status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, dtu: { id: 'dtu-e2e-1', title: body.title } }) });
    });
    await page.route('**/api/dtus/dtu-e2e-1', async (route) => {
      if (route.request().method() === 'OPTIONS') return corsFulfill(route, { status: 204 });
      if (route.request().method() !== 'DELETE') return route.fallback();
      cards.splice(0, cards.length);
      return corsFulfill(route, { status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) });
    });

    await page.goto('/lenses/dtus', { waitUntil: 'domcontentloaded' });
    await expect(page).not.toHaveURL(/\/login/);

    // React can leave the server-streamed copy of the page in a hidden <div>
    // for a moment while it re-renders the page on the client (a context
    // change above a still-streaming Suspense boundary does this). That copy
    // is never shown, so match only visible elements; two visible copies
    // still fail strict mode.
    const create = page.getByTestId('bd-new').filter({ visible: true });
    await expect(create).toBeVisible({ timeout: 60_000 });
    const dialog = page.getByRole('dialog', { name: 'Create New DTU' });
    await expect(async () => {
      await create.click();
      await expect(dialog).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    await dialog.getByPlaceholder('A descriptive title for this thought...').fill('Reload note');
    await dialog.getByPlaceholder('The thought content...').fill('created from the button');
    await dialog.getByRole('button', { name: 'Create DTU' }).click();
    await expect(dialog).toHaveCount(0);

    const open = page.getByRole('button', { name: 'Open Reload note' });
    await expect(open).toBeVisible();
    await open.click();
    await expect(page.getByTestId('bd-card-title')).toHaveText('Reload note');

    const deleted = page.waitForRequest((req) => req.method() === 'DELETE' && req.url().includes('/api/dtus/dtu-e2e-1'));
    await page.getByRole('button', { name: 'Delete Reload note' }).click();
    await page.getByRole('button', { name: 'Confirm delete Reload note' }).click();
    await deleted;
    await expect(page.getByTestId('bd-stage')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Open Reload note' })).toHaveCount(0);

    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('bd-new').filter({ visible: true })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('button', { name: 'Open Reload note' })).toHaveCount(0);
  });

  test("someone else's card offers no delete", async ({ page }) => {
    await mockBinder(page, [binderCard('dtu-other', 'Not mine', false)]);
    let deletes = 0;
    page.on('request', (req) => { if (req.method() === 'DELETE') deletes += 1; });

    await page.goto('/lenses/dtus?card=dtu-other', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('bd-card-title')).toHaveText('Not mine', { timeout: 60_000 });
    await expect(page.getByRole('button', { name: 'Delete Not mine' })).toHaveCount(0);
    expect(deletes).toBe(0);
  });

  test('a refused delete says so and the card stays', async ({ page }) => {
    await mockBinder(page, [binderCard('dtu-mine', 'Kept note', true)]);
    await page.route('**/api/dtus/dtu-mine', (route) => {
      if (route.request().method() === 'OPTIONS') return corsFulfill(route, { status: 204 });
      if (route.request().method() !== 'DELETE') return route.fallback();
      return corsFulfill(route, { status: 403, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'unauthorized: you can only delete your own DTUs' }) });
    });

    await page.goto('/lenses/dtus?card=dtu-mine', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('bd-card-title')).toHaveText('Kept note', { timeout: 60_000 });
    await page.getByRole('button', { name: 'Delete Kept note' }).click();
    await page.getByRole('button', { name: 'Confirm delete Kept note' }).click();
    await expect(page.getByText('It could not be deleted.')).toBeVisible();
    await expect(page.getByTestId('bd-card-title')).toHaveText('Kept note');
  });
});
