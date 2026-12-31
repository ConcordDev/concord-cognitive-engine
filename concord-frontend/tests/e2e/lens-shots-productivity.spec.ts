// Productivity screenshots against the real server (see _lens-shots.ts).
import { expect } from '@playwright/test';
import { defineLensShots } from './_lens-shots';

defineLensShots({
  id: 'productivity',
  route: '/lenses/productivity',
  landmark: { role: 'navigation', name: /Productivity rooms/ },
  prepare: async (page) => {
    await page.getByLabel('Quick add').fill('E2E screenshot slip: water the plants every weekday 9am');
    await page.getByRole('button', { name: 'Preview filing' }).click();
    await page.getByRole('button', { name: 'Confirm and file' }).click();
    await expect(page.getByText(/saved just now/)).toBeVisible({ timeout: 15_000 });
  },
});
