// Voice screenshots against the real server (see _lens-shots.ts).
import { expect } from '@playwright/test';
import { defineLensShots } from './_lens-shots';

defineLensShots({
  id: 'voice',
  route: '/lenses/voice',
  landmark: { role: 'navigation', name: /Voice rooms/ },
  prepare: async (page) => {
    // A real timed strip saved on the server, so the Strips room has bands to draw.
    await page.getByRole('button', { name: 'Record', exact: true }).click();
    await page.getByLabel(/Everyone here knows we're recording/).check();
    await page.locator('#strip-title').fill('E2E screenshot strip');
    await page.locator('#strip-duration').fill('90');
    await page.locator('#strip-lines').fill('0:00 Dana: We will ship the strip on Friday.\n0:40 Jonas: I will check the paper feed.');
    await page.getByRole('button', { name: 'Save strip' }).click();
    await expect(page.getByRole('heading', { name: 'E2E screenshot strip' })).toBeVisible({ timeout: 15_000 });
  },
});
