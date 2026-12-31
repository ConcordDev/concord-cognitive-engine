// Daily screenshots against the real server (see _lens-shots.ts).
import { expect } from '@playwright/test';
import { defineLensShots } from './_lens-shots';

defineLensShots({
  id: 'daily',
  route: '/lenses/daily',
  landmark: { role: 'navigation', name: /Daily rooms/ },
  prepare: async (page) => {
    await page.getByLabel('Diary entry').fill('E2E screenshot line: the first page of this diary.');
    await page.getByRole('button', { name: /Save entry/ }).first().click();
    await expect(page.getByText(/inked into the \d{4} slot/)).toBeVisible({ timeout: 15_000 });
  },
});
