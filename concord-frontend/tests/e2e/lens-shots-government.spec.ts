// Government screenshots against the real server (see _lens-shots.ts).
import { expect } from '@playwright/test';
import { defineLensShots } from './_lens-shots';

defineLensShots({
  id: 'government',
  route: '/lenses/government',
  landmark: { role: 'navigation', name: /Vault rooms/ },
  prepare: async (page) => {
    // One real FOIA draft saved on the server.
    await page.getByRole('button', { name: 'Oversight', exact: true }).click();
    await page.getByLabel('FOIA agency').fill('Town Clerk');
    await page.getByLabel('FOIA subject').fill('Road salt contracts 2026');
    await page.getByLabel('FOIA body').fill('Copies of the 2026 road salt purchase contracts.');
    await page.getByRole('button', { name: 'Save FOIA draft' }).click();
    await expect(page.getByText(/Road salt contracts 2026/).first()).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Case Files' }).click();
  },
});
