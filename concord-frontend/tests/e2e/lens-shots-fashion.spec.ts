// Fashion screenshots against the real server (see _lens-shots.ts).
import { expect } from '@playwright/test';
import { defineLensShots } from './_lens-shots';

defineLensShots({
  id: 'fashion',
  route: '/lenses/fashion',
  landmark: { role: 'navigation', name: /Fashion rooms/ },
  prepare: async (page) => {
    // One real piece hung on the rail on the server.
    await page.locator('#piece-name').fill('E2E screenshot cream knit');
    await page.getByRole('button', { name: '+ Add piece' }).click();
    await expect(page.getByText('E2E screenshot cream knit').first()).toBeVisible({ timeout: 15_000 });
  },
});
