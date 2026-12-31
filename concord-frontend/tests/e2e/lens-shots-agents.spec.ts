// Agents screenshots against the real server (see _lens-shots.ts).
import { expect } from '@playwright/test';
import { defineLensShots } from './_lens-shots';

defineLensShots({
  id: 'agents',
  route: '/lenses/agents',
  landmark: { role: 'navigation', name: /Loom rooms/ },
  prepare: async (page) => {
    // One real agent threaded on the server, so the loom has a row.
    await page.getByLabel('Agent name').fill('E2E screenshot sorter');
    await page.getByLabel('Agent goal').fill('Sort my notes by topic');
    await page.getByRole('button', { name: 'Thread agent' }).click();
    await expect(page.getByText('E2E screenshot sorter').first()).toBeVisible({ timeout: 15_000 });
  },
});
