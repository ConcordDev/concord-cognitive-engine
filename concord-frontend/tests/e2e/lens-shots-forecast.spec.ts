// Forecast screenshots against the real server (see _lens-shots.ts).
import { expect } from '@playwright/test';
import { defineLensShots } from './_lens-shots';

defineLensShots({
  id: 'forecast',
  route: '/lenses/forecast',
  landmark: { role: 'navigation', name: /Forecast rooms/ },
  prepare: async (page) => {
    // A real saved place on the server; then back to the Outlook drum.
    // By room tab: the Real weather page also has a "Fetch real weather" button.
    const rooms = page.getByRole('navigation', { name: 'Forecast rooms' });
    await rooms.getByRole('button', { name: 'Real weather' }).click();
    await page.locator('#place-name').fill('E2E screenshot field');
    await page.locator('#place-lat').fill('41.7');
    await page.locator('#place-lon').fill('-73.93');
    await page.getByRole('button', { name: 'Save place' }).click();
    await expect(page.getByText('E2E screenshot field', { exact: true })).toBeVisible({ timeout: 15_000 });
    await rooms.getByRole('button', { name: 'Outlook' }).click();
  },
});
