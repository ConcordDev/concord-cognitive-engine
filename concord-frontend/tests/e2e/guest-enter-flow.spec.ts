import { test, expect } from '@playwright/test';
import { blockUnmockedApi, corsFulfill } from './_helpers';

/**
 * GB-1536 §6d (e2e half) — "Enter means Enter", driven in a real
 * browser against the built app:
 *
 *   - Explore as a guest lands on /hub with Log in / Sign up in the
 *     topbar. Choosing this link is not an action on the hub.
 *   - The removed screens (/explore, /onboarding, location) 308
 *     to /hub; brain-mode STAYS (founder ruling) as the one kept
 *     post-signup step, carrying the return-to.
 *   - On a lens, a guest who tries to ACT (sending a chat message)
 *     goes to the one signup form at /register (CB-1595) with the
 *     draft stashed — the message is never sent.
 *   - Completing signup navigates back to exactly the page the guest
 *     was on (the return-to), once through brain-mode.
 *
 * The post-auth draft RESTORE is covered at unit level
 * (tests/guest-return-to.test.ts + the rail's useRestoredDraft wiring);
 * the live post-deploy re-walk covers the full round trip.
 */

const LENS_PATH = '/lenses/chem';
const CHAT_PATH = '/lenses/chat';

test.describe('GB-1536 guest entry', () => {
  test.beforeEach(async ({ page }) => {
    await blockUnmockedApi(page);
    // These are guests: no session. blockUnmockedApi answers every /api call
    // with 200, which made /api/auth/me read as signed in, so the landing's
    // session probe fired window.location.replace('/hub') and raced the next
    // page.goto (net::ERR_ABORTED whenever the replace landed first).
    // Registered after blockUnmockedApi, so it takes precedence.
    await page.route('**/api/auth/me', (route) =>
      corsFulfill(route, { status: 401, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'not_authenticated' }) }),
    );
  });

  test('Create a free account leads to signup; guest access lands on /hub and stays there', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('link', { name: 'Create a free account' })).toHaveAttribute('href', '/register');
    await page.goto('/register');
    // The guest door: a click followed by a full navigation. That click must not count
    // as an action on the hub (it used to bounce every guest straight back to /register).
    await Promise.all([
      page.waitForURL(/\/hub$/, { waitUntil: 'domcontentloaded' }),
      page.getByRole('link', { name: 'Explore as a guest' }).click({ noWaitAfter: true }),
    ]);
    await expect(page.getByRole('button', { name: 'Sign up' }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Log in' }).first()).toBeVisible();
    await page.waitForTimeout(3000);
    await expect(page).toHaveURL(/\/hub$/);
  });

  test('the mobile header and Apps gem open the same drawer, separately from Home', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/hub');
    const menu = page.getByRole('button', { name: 'Open navigation menu' });
    const drawer = page.getByRole('dialog', { name: 'Apps' });
    await menu.click();
    await expect(drawer).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toBeFocused();
    await page.getByTestId('mobile-nav-gem').click();
    await expect(drawer).toBeVisible();
    await expect(page).toHaveURL(/\/hub$/);
  });

  test('the removed post-Enter screens redirect to /hub (brain-mode is NOT one of them)', async ({ page }) => {
    for (const gone of ['/explore', '/explore/engine', '/onboarding', '/onboarding/location']) {
      await page.goto(gone);
      await expect(page, gone).toHaveURL(/\/hub$/);
    }
  });

  test('a guest acting on a lens goes to signup with the draft stashed, nothing sent', async ({ page }) => {
    const draft = 'size a beam for a 4 metre span';
    // Guest-read lens actions may still go out (the server rules on them); the message must not.
    const leaked: string[] = [];
    page.on('request', (req) => {
      if (req.method() === 'GET' || !req.url().includes('/api/')) return;
      if (/\/api\/chat/.test(req.url()) || (req.postData() || '').includes(draft)) leaked.push(req.url());
    });

    await page.goto(CHAT_PATH);
    // Browsing is allowed: the lens renders for the guest, with sign-up in the topbar.
    await expect(page).toHaveURL(/\/lenses\/chat$/);
    await expect(page.getByRole('button', { name: 'Sign up' }).first()).toBeVisible();

    const box = page.locator('textarea').first();
    await box.fill(draft);
    await page.getByRole('button', { name: 'Send message' }).click();

    // CB-1595: acting goes to the one signup form, carrying the return-to…
    await expect(page).toHaveURL(/\/register\?from=%2Flenses%2Fchat$/);

    // …the intent draft is stashed under the lens's returnTo…
    const stashKeys = await page.evaluate(() =>
      Object.keys(sessionStorage).filter((k) => k.startsWith('concord_guest_draft:')),
    );
    expect(stashKeys.length).toBe(1);
    expect(stashKeys[0]).toContain('/lenses/chat');

    // …and nothing was sent anywhere.
    expect(leaked).toEqual([]);
  });

  test('signup from a lens navigates back to the return-to', async ({ page }) => {
    await page.route('**/api/auth/register', (route) =>
      corsFulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          token: 'e2e-token',
          user: { id: 'e2e-user', username: 'guest-turned-member', email: 'g@example.com' },
        }),
      }),
    );
    await page.route('**/api/auth/me', (route) =>
      corsFulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          user: { id: 'e2e-user', username: 'guest-turned-member', email: 'g@example.com', needsOnboarding: true },
        }),
      }),
    );

    await page.goto(`${LENS_PATH}?study=beam-1`);
    await page.getByRole('button', { name: 'Sign up' }).first().click();
    // CB-1595: the one signup form at /register, carrying the return-to.
    await expect(page).toHaveURL(/\/register\?from=%2Flenses%2Fchem%3Fstudy%3Dbeam-1$/);

    // Typing before the form hydrates loses keystrokes, so fill until every field holds its value.
    const fields: Array<[string, string]> = [
      ['#username', 'guest-turned-member'], ['#email', 'g@example.com'],
      ['#date-of-birth', '1990-01-01'], ['#password', 'a-strong-password-1'],
    ];
    await expect(async () => {
      for (const [sel, value] of fields) await page.locator(sel).fill(value);
      for (const [sel, value] of fields) await expect(page.locator(sel)).toHaveValue(value, { timeout: 1000 });
    }).toPass({ timeout: 30000 });
    await page.getByRole('checkbox').check();
    await page.getByRole('button', { name: /create account/i }).click();

    // Founder ruling on the GB-1536 flag: a NEW account routes once
    // through the kept brain-mode screen, carrying the return-to…
    await expect(page).toHaveURL(/\/onboarding\/brain-mode\?from=/, { timeout: 30000 });
    // …and after the choice it hard-lands back exactly where the
    // guest was.
    await page.getByRole('button', { name: 'Return to Chem' }).click();
    await expect(page).toHaveURL(/\/lenses\/chem\?study=beam-1$/);
  });
});
