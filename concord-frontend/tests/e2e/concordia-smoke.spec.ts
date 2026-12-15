/**
 * Concordia Phase 4 Smoke Tests (Playwright — chromium only)
 *
 * Validates that the world lens page loads and all Phase 4 toolbar panels
 * are reachable without uncaught JS errors.
 */

import { test, expect, type Locator, type Page } from '@playwright/test';
import { mockAuthSuccess } from './_helpers';

test.use({ browserName: 'chromium' });

test.describe('Concordia World Lens — Smoke', () => {
  test.beforeEach(async ({ page }) => {
    // Capture uncaught errors
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/lenses/world', { waitUntil: 'domcontentloaded', timeout: 30000 });

    // Give React time to hydrate
    await page.waitForTimeout(1500);

    // Attach errors array for use in tests
    (page as unknown as { _capturedErrors: string[] })._capturedErrors = errors;
  });

  test('page loads without fatal JS errors', async ({ page }) => {
    const errors = (page as unknown as { _capturedErrors: string[] })._capturedErrors ?? [];
    // Filter out expected/non-fatal noise:
    //   - React dev warnings (Warning: …)
    //   - ReactDOM hydration mismatches that recover
    //   - WebGL / Three.js warnings in headless mode (ANGLE, WebGL fallbacks)
    //   - Network errors from unconfigured infra in CI (Ollama 503 if model
    //     not loaded yet, federation peers offline, etc.) — these are a
    //     test-env artifact, not a product bug.
    //   - AbortErrors from in-flight requests when the page navigates fast
    const ignorablePatterns = [
      /^Warning:/i,
      /ReactDOM/,
      /WebGL|ANGLE/i,
      /Failed to fetch/i,
      /NetworkError|net::ERR_/i,
      /AbortError/i,
      /Hydration/i,
      /503|502|504/,        // upstream-unavailable echoes from server
      /Ollama|brain_offline/i,
      /federation|peer/i,
    ];
    const fatal = errors.filter((e) => !ignorablePatterns.some((p) => p.test(e)));
    if (fatal.length > 0) {
      // Surface the actual errors in the failure message so a real regression
      // shows up clearly instead of a generic "fatal errors found."
      console.error('Fatal JS errors during /lenses/world load:\n' + fatal.join('\n---\n'));
    }
    expect(fatal).toHaveLength(0);
  });

  test('page has a canvas element when Explore 3D is available', async ({ page }) => {
    // Try to find and click the Explore 3D button
    const exploreBtn = page.locator('button:has-text("Explore 3D"), button:has-text("Explore")').first();
    if (await exploreBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
      await exploreBtn.click();
      await page.waitForTimeout(500);
    }

    // Canvas may or may not be present depending on render mode
    const canvas = page.locator('canvas');
    const hasCanvas = await canvas.count() > 0;
    // Not a failure if canvas isn't rendered — just validate page structure is sane
    if (hasCanvas) {
      await expect(canvas.first()).toBeVisible();
    }
  });
});

/**
 * Gameplay-toolbar panels (Board, Events, Arena, Jobs, Lore).
 *
 * The world lens now opens on the Unity shell (components/world/WorldUnityShell),
 * and the toolbar that opens these panels lives on the OS world surface
 * (components/world/WorldOsSurface), reached with ?surface=os and then the
 * "World (3D)" view. These tests used to look for the buttons on the default
 * page, found none, and skipped themselves on every run, so they checked
 * nothing. They now go where the buttons are, and fail if a button or its
 * panel is missing instead of skipping.
 */
test.describe('Concordia World Lens — toolbar panels', () => {
  // The toolbar is a single row of ~30 buttons centred over the scene; a
  // 1920px window keeps the whole row on screen so the clicks are real ones.
  test.use({ viewport: { width: 1920, height: 1080 } });

  test.beforeEach(async ({ page }) => {
    // Signed-in session with the first-run overlays dismissed, so no
    // onboarding or cookie banner sits over the toolbar.
    await mockAuthSuccess(page);
    await page.goto('/lenses/world?surface=os', { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.getByRole('button', { name: 'World (3D)' }).click({ timeout: 30000 });
    await expect(page.getByTestId('world-gameplay-toolbar')).toBeVisible({ timeout: 30000 });
  });

  const panels: Array<{ button: string; title: (page: Page) => Locator }> = [
    { button: 'Board', title: (page) => page.getByRole('heading', { name: 'Leaderboard', exact: true }) },
    { button: 'Events', title: (page) => page.getByText('Event board', { exact: true }) },
    { button: 'Arena', title: (page) => page.getByRole('heading', { name: 'Arena', exact: true }) },
    { button: 'Jobs', title: (page) => page.getByRole('heading', { name: 'Jobs Board', exact: true }) },
    { button: 'Lore', title: (page) => page.getByRole('heading', { name: 'World Chronicle', exact: true }) },
  ];

  for (const { button, title } of panels) {
    test(`${button} panel opens and closes from the toolbar`, async ({ page }) => {
      const toolbarBtn = page
        .getByTestId('world-gameplay-toolbar')
        .getByRole('button', { name: button, exact: true });
      const panelTitle = title(page);

      await expect(panelTitle).toBeHidden();
      await toolbarBtn.click();
      await expect(panelTitle).toBeVisible({ timeout: 10000 });

      // The toolbar button toggles its panel.
      await toolbarBtn.click();
      await expect(panelTitle).toBeHidden({ timeout: 10000 });
    });
  }
});
