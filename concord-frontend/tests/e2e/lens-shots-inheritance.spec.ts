// Inheritance screenshots against the real server (see _lens-shots.ts).
import { expect } from '@playwright/test';
import { defineLensShots } from './_lens-shots';

defineLensShots({
  id: 'inheritance',
  route: '/lenses/inheritance',
  landmark: { role: 'navigation', name: /Estate box rooms/ },
  prepare: async (page) => {
    // One real document record added on the server.
    await page.getByText('+ Add document').first().click();
    await page.getByLabel('Document name').fill('E2E screenshot will copy');
    await page.getByText('Add to box').first().click();
    await expect(page.getByText(/Document added to your box/)).toBeVisible({ timeout: 15_000 });
  },
});
