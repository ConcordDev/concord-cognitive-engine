// Education screenshots against the real server (see _lens-shots.ts).
import { expect } from '@playwright/test';
import { defineLensShots } from './_lens-shots';

defineLensShots({
  id: 'education',
  route: '/lenses/education',
  landmark: { role: 'navigation', name: /^Rooms$/ },
  prepare: async (page) => {
    // Open the Register, the teacher's ledger, for a fresh account.
    await page.getByTestId('rr-nav-register').click();
    await expect(page.getByRole('navigation', { name: 'Register rooms' }).or(page.getByText(/register/i).first())).toBeVisible({ timeout: 15_000 });
  },
});
