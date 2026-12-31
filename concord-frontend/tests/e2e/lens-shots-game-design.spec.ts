// Game Design screenshots against the real server (see _lens-shots.ts).
import { expect } from '@playwright/test';
import { defineLensShots } from './_lens-shots';

defineLensShots({
  id: 'game-design',
  route: '/lenses/game-design',
  landmark: { role: 'navigation', name: /Prototype Box rooms/ },
  prepare: async (page) => {
    // One real prototype created on the server.
    await page.locator('#gd-new-game-title').fill('E2E screenshot relay');
    await page.getByRole('button', { name: 'Create prototype' }).click();
    await expect(page.getByText('E2E screenshot relay').first()).toBeVisible({ timeout: 15_000 });
  },
});
