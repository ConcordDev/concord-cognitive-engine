// Language screenshots against the real server (see _lens-shots.ts).
import { expect } from '@playwright/test';
import { defineLensShots } from './_lens-shots';

defineLensShots({
  id: 'linguistics',
  route: '/lenses/linguistics',
  landmark: { role: 'navigation', name: /Language rooms/ },
  prepare: async (page) => {
    // One real phrase saved in pencil on the server.
    await page.locator('#phrase-source').fill('Where is the train station?');
    await page.locator('#phrase-target').fill('Onde fica a estação de comboios?');
    await page.getByRole('button', { name: 'Add phrase in pencil' }).click();
    await expect(page.getByText('Where is the train station?').first()).toBeVisible({ timeout: 15_000 });
  },
});
