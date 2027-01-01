// Whiteboard screenshots against the real server (see _lens-shots.ts).
import { expect } from '@playwright/test';
import { defineLensShots } from './_lens-shots';

defineLensShots({
  id: 'whiteboard',
  route: '/lenses/whiteboard',
  landmark: { role: 'navigation', name: /Whiteboard rooms/ },
  prepare: async (page) => {
    // A real board with one sticky, saved on the server, so the canvas has something on it.
    await page.getByRole('button', { name: 'Create your first board' }).click();
    await page.locator('#new-board-title').fill('E2E screenshot board');
    await page.getByRole('button', { name: 'Create board' }).click();
    await page.getByLabel('Words for the next element').fill('E2E sticky on the glass');
    await page.getByRole('button', { name: 'Sticky' }).click();
    await page.getByRole('button', { name: 'Save board' }).click();
    await expect(page.getByText(/Saved on the server/)).toBeVisible({ timeout: 15_000 });
  },
});
