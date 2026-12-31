// Mine screenshots against the real server (see _lens-shots.ts).
import { expect } from '@playwright/test';
import { defineLensShots } from './_lens-shots';

defineLensShots({
  id: 'mining',
  route: '/lenses/mining',
  landmark: { role: 'navigation', name: /Long section rooms/ },
  prepare: async (page) => {
    // A real site saved on the server, so the Sites room has a row.
    await page.getByRole('button', { name: 'Sites' }).click();
    await page.getByLabel('Site name').fill('E2E screenshot ridge');
    await page.getByRole('button', { name: 'Record site' }).click();
    await expect(page.getByText('E2E screenshot ridge').first()).toBeVisible({ timeout: 15_000 });
  },
});
