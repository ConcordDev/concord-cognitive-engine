// concord-frontend/tests/e2e/lens-shots.spec.ts
//
// Lens screenshots against the real server, for redesign review.
//
// Each lens listed here is opened as a freshly registered real account (no
// mocks), at desktop and phone width, in the light and the dark theme. The
// pictures are attached to the Playwright report, which CI uploads as the
// playwright-report-core artifact on every run, so a redesign can be looked
// at from a PR without a local browser. Each shot also checks that the lens
// rendered its own main region and no error boundary.
//
// Add a lens by adding its route and the accessible name of a landmark only
// that lens renders.

import { test, expect, type APIRequestContext, type Page } from '@playwright/test';

const BACKEND = process.env.CONCORD_API_BASE || 'http://localhost:5050';

interface LensShot {
  id: string;
  route: string;
  landmark: { role: 'region' | 'navigation' | 'main'; name: RegExp };
  /** Optional real actions before the picture, through the UI and the real server. */
  prepare?: (page: Page) => Promise<void>;
}

const LENSES: LensShot[] = [
  {
    id: 'daily', route: '/lenses/daily', landmark: { role: 'navigation', name: /Daily rooms/ },
    prepare: async (page) => {
      await page.getByLabel('Diary entry').fill('E2E screenshot line: the first page of this diary.');
      await page.getByRole('button', { name: /Save entry/ }).first().click();
      await expect(page.getByText(/inked into the \d{4} slot/)).toBeVisible({ timeout: 15_000 });
    },
  },
];

const SIZES = [
  { id: 'desktop', width: 1440, height: 900 },
  { id: 'phone', width: 390, height: 844 },
] as const;
const THEMES = ['light', 'dark'] as const;

async function realSession(request: APIRequestContext) {
  const uniq = `lensshots_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const email = `${uniq}@concord-smoke.test`;
  const password = 'PlaywrightShots!7731';
  await request.post(`${BACKEND}/api/auth/register`, {
    data: { username: uniq, email, password, _t: Date.now() - 3_500 },
    headers: { 'content-type': 'application/json' },
  });
  const login = await request.post(`${BACKEND}/api/auth/login`, {
    data: { email, password },
    headers: { 'content-type': 'application/json' },
  });
  const raw = (login.headersArray() as Array<{ name: string; value: string }>)
    .filter((h) => h.name.toLowerCase() === 'set-cookie').map((h) => h.value);
  if (raw.length === 0) throw new Error(`No Set-Cookie on /api/auth/login. status=${login.status()}`);
  return raw.map((r) => {
    const [pair] = r.split(';');
    const [name, value] = pair.split('=');
    return { name: name.trim(), value: value?.trim() ?? '', domain: 'localhost', path: '/' };
  });
}

async function applyTheme(page: Page, theme: (typeof THEMES)[number]) {
  // The app is dark unless <html> carries .light (ThemeToggle, key concord_theme).
  await page.addInitScript((t) => {
    try { localStorage.setItem('concord_theme', t); } catch { /* ignore */ }
  }, theme);
}

test.describe('lens screenshots (real server)', () => {
  for (const lens of LENSES) {
    for (const size of SIZES) {
      for (const theme of THEMES) {
        test(`${lens.id} ${size.id} ${theme}`, async ({ browser, request }, testInfo) => {
          const context = await browser.newContext({
            viewport: { width: size.width, height: size.height },
            reducedMotion: 'reduce',
            colorScheme: theme,
          });
          await context.addCookies(await realSession(request));
          const page = await context.newPage();
          await applyTheme(page, theme);
          await page.goto(lens.route, { waitUntil: 'domcontentloaded' });
          await page.evaluate((t) => { document.documentElement.classList.toggle('light', t === 'light'); }, theme);
          await expect(page.getByRole(lens.landmark.role, { name: lens.landmark.name }).first()).toBeVisible({ timeout: 30_000 });
          await expect(page.getByText(/Something went wrong|Application error/i)).toHaveCount(0);
          if (lens.prepare) await lens.prepare(page);
          await page.waitForTimeout(800);
          await testInfo.attach(`${lens.id}-${size.id}-${theme}.png`, {
            body: await page.screenshot({ fullPage: true }),
            contentType: 'image/png',
          });
          await context.close();
        });
      }
    }
  }
});
