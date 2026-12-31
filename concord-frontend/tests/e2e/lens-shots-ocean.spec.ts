// Ocean screenshots against the real server (see _lens-shots.ts).
import { expect } from '@playwright/test';
import { defineLensShots } from './_lens-shots';

defineLensShots({
  id: 'ocean',
  route: '/lenses/ocean',
  landmark: { role: 'navigation', name: /Tide Staff rooms/ },
  prepare: async (page) => {
    // A real spot saved on the server, so the Logbook has a row; then back to Tides.
    await page.getByRole('button', { name: 'Logbook' }).click();
    await page.getByLabel('Spot name').fill('E2E screenshot jetty');
    await page.getByRole('button', { name: 'Add spot' }).click();
    await expect(page.getByRole('strong').filter({ hasText: 'E2E screenshot jetty' })).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Tides' }).click();
  },
});
