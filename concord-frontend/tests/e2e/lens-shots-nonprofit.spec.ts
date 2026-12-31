// Nonprofit screenshots against the real server (see _lens-shots.ts).
import { expect } from '@playwright/test';
import { defineLensShots } from './_lens-shots';

defineLensShots({
  id: 'nonprofit',
  route: '/lenses/nonprofit',
  landmark: { role: 'navigation', name: /Nonprofit rooms/ },
  prepare: async (page) => {
    // One real campaign planted on the server.
    await page.getByLabel('Campaign name').fill('Winter coat drive');
    await page.getByLabel('Campaign goal').fill('5000');
    await page.getByRole('button', { name: 'Plant campaign' }).click();
    await expect(page.getByText(/Winter coat drive/).first()).toBeVisible({ timeout: 15_000 });
  },
});
