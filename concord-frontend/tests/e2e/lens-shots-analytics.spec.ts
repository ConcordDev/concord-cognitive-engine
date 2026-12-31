// Analytics screenshots against the real server (see _lens-shots.ts).
import { expect } from '@playwright/test';
import { defineLensShots } from './_lens-shots';

defineLensShots({
  id: 'analytics',
  route: '/lenses/analytics',
  landmark: { role: 'navigation', name: /Green-Bar rooms/ },
  prepare: async (page) => {
    // One real tracked event saved on the server, so the Tables room has a table.
    await page.getByLabel('Event name').fill('e2e_screenshot');
    await page.getByRole('button', { name: 'Track event' }).click();
    await expect(page.getByText(/e2e_screenshot/).first()).toBeVisible({ timeout: 15_000 });
  },
});
