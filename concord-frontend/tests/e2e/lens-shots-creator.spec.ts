// Creator screenshots against the real server (see _lens-shots.ts).
import { expect } from '@playwright/test';
import { defineLensShots } from './_lens-shots';

defineLensShots({
  id: 'creator',
  route: '/lenses/creator',
  landmark: { role: 'navigation', name: /Creator rooms/ },
  prepare: async (page) => {
    // One real creation saved on the server.
    await page.getByRole('button', { name: 'Creations' }).first().click();
    await page.locator('#creation-title').fill('Golden Hour Loops');
    await page.getByRole('button', { name: 'Add creation' }).click();
    await expect(page.getByText('Golden Hour Loops').first()).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Overview' }).first().click();
  },
});
