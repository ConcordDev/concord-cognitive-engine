// Security screenshots against the real server (see _lens-shots.ts).
import { expect } from '@playwright/test';
import { defineLensShots } from './_lens-shots';

defineLensShots({
  id: 'security',
  route: '/lenses/security',
  landmark: { role: 'navigation', name: /Security rooms/ },
  prepare: async (page) => {
    // One real asset registered on the server, then back to the dashboard.
    await page.getByRole('button', { name: 'Assets', exact: true }).click();
    await page.getByLabel('Asset name').fill('E2E screenshot gate server');
    await page.getByRole('button', { name: 'Register asset' }).click();
    await expect(page.getByText('E2E screenshot gate server').first()).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Dashboard', exact: true }).click();
  },
});
