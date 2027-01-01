// Astronomy screenshots against the real server (see _lens-shots.ts).
import { expect } from '@playwright/test';
import { defineLensShots } from './_lens-shots';

defineLensShots({
  id: 'astronomy',
  route: '/lenses/astronomy',
  landmark: { role: 'navigation', name: /Dome rooms/ },
  prepare: async (page) => {
    // A stated observer location, so the dome computes real positions for it.
    await page.getByLabel('Latitude').fill('41.7');
    await page.getByLabel('Longitude').fill('-73.93');
    await page.getByRole('button', { name: 'Set location' }).click();
    await expect(page.getByText(/Set: 41\.7, -73\.93/)).toBeVisible({ timeout: 15_000 });
  },
});
