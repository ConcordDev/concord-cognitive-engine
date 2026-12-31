// Mind — Weather inside screenshots against the real server (see _lens-shots.ts).
import { expect } from '@playwright/test';
import { defineLensShots } from './_lens-shots';

defineLensShots({
  id: 'mind',
  route: '/lenses/mind',
  landmark: { role: 'main', name: /.*/ },
  prepare: async (page) => {
    // Open Patterns, then the Weather inside room. No check-in is recorded,
    // so the map shows its honest empty state.
    await page.getByRole('button', { name: 'Patterns' }).first().click();
    await page.getByRole('button', { name: 'Weather inside' }).click();
    await expect(page.getByRole('navigation', { name: /Weather Inside rooms/ })).toBeVisible({ timeout: 15_000 });
  },
});
