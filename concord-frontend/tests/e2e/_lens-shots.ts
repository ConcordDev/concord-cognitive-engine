// concord-frontend/tests/e2e/_lens-shots.ts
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
// Each lens has its own lens-shots-<lens>.spec.ts that calls defineLensShots
// with its route, the accessible name of a landmark only that lens renders,
// and optional real actions to take before the picture.

import { test, expect, type APIRequestContext, type Page } from '@playwright/test';

const BACKEND = process.env.CONCORD_API_BASE || 'http://localhost:5050';

export interface LensShot {
  id: string;
  route: string;
  landmark: { role: 'region' | 'navigation' | 'main'; name: RegExp };
  /** Optional real actions before the picture, through the UI and the real server. */
  prepare?: (page: Page) => Promise<void>;
}

const SIZES = [
  { id: 'desktop', width: 1440, height: 900 },
  { id: 'phone', width: 390, height: 844 },
] as const;
const THEMES = ['light', 'dark'] as const;

async function realSession(request: APIRequestContext) {
  const uniq = `lensshots_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const email = `${uniq}@concord-smoke.test`;
  // A fresh throwaway password per run, made from the run's unique id.
  const password = `Shots-${uniq}-9!`;
  // Sign-up needs a date of birth for the 18+ check; this throwaway test
  // account uses a fixed adult date, as the other e2e specs do.
  const reg = await request.post(`${BACKEND}/api/auth/register`, {
    data: { username: uniq, email, password, dateOfBirth: '1990-01-01', _t: Date.now() - 3_500 },
    headers: { 'content-type': 'application/json' },
  });
  if (!reg.ok()) throw new Error(`Sign-up refused. status=${reg.status()} ${await reg.text()}`);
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

export function defineLensShots(lens: LensShot) {
  test.describe(`${lens.id} screenshots (real server)`, () => {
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
  });
}
