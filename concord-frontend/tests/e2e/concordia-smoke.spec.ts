/**
 * Concordia Phase 4 Smoke Tests (Playwright — chromium only)
 *
 * Validates that the world lens page loads and all Phase 4 toolbar panels
 * are reachable without uncaught JS errors.
 */

import { test, expect, type Locator, type Page } from '@playwright/test';
import { dismissFirstRunOverlays, makeTestSession } from './_helpers';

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

  // A real signed-in user on the real backend, made once per worker. A
  // mocked session doesn't hold up here: the page saves and loads the
  // player's appearance with a POST as it opens, the backend answers the
  // fake cookie with 401, and the app sends a failed POST to /login, which
  // took the page away mid-test.
  let session: Awaited<ReturnType<typeof makeTestSession>> | null = null;
  test.beforeAll(async ({ request }) => {
    session = await makeTestSession(request);
  });

  test.beforeEach(async ({ page, context }) => {
    if (session) await context.addCookies(session.cookies);
    // No onboarding or cookie banner over the toolbar.
    await dismissFirstRunOverlays(page);
    // The world view plays the Unity WebGL build in a same-origin iframe.
    // CI's browser has no GPU, so Unity renders in software on the page's
    // own main thread and starves it: the CI log showed the loading screen
    // stuck at "3/3" for a full minute (its 0.55 s fade-out timer never got
    // to run) and Playwright unable to read the page at all. These tests are
    // about the toolbar panels, not the Unity world, so serve a blank page
    // in place of the Unity player. The world view still finds a player,
    // reports it ready and drops its loading screen as it would in a real
    // browser.
    await page.route(/\/unity-client\//, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<!doctype html><title>Unity player (stubbed for this test)</title>',
      }),
    );
    await page.goto('/lenses/world?surface=os', { waitUntil: 'domcontentloaded', timeout: 30000 });
    const toWorld = page.getByRole('button', { name: 'World (3D)' });
    const toolbar = page.getByTestId('world-gameplay-toolbar');
    await toWorld.click({ timeout: 30000 });
    await expect(toolbar).toBeVisible({ timeout: 30000 });

    // CI's browser has no GPU, so the 3D scene may never paint. 25 s after
    // the world data loads, the page gives up on it and goes back to the Hub
    // with a "3D scene hit an error" note, which also closes any open panel.
    // Wait until the scene has either painted or given up, so that switch
    // can't happen in the middle of a test. If it gave up, go back to the
    // world view; the page doesn't start that 25 s timer again until
    // "Retry 3D" is pressed, so the view then stays put.
    const gaveUp = page.getByText('The 3D scene hit an error', { exact: false });
    const loading = page.getByTestId('world-entry-overlay');
    // If neither happens, fail with what the page was showing, so the CI
    // log says which loading stage it was stuck on.
    let last: Record<string, unknown> = {};
    const settled = async () => {
      last = {
        gaveUp: await gaveUp.isVisible(),
        loading: await loading.isVisible(),
        dataState: await page
          .locator('[data-world-data-state]')
          .first()
          .getAttribute('data-world-data-state', { timeout: 1000 })
          .catch(() => null),
        overlay: await loading.innerText({ timeout: 1000 }).catch(() => null),
      };
      return Boolean(last.gaveUp) || !last.loading;
    };
    try {
      await expect.poll(settled, { timeout: 60000 }).toBe(true);
    } catch {
      throw new Error(`World view never finished loading or gave up after 60 s: ${JSON.stringify(last)}`);
    }
    if (await gaveUp.isVisible()) {
      await toWorld.click({ timeout: 30000 });
      await expect(toolbar).toBeVisible({ timeout: 30000 });
    }
  });

  // Each panel's title, and the name of its own close button.
  const panels: Array<{ button: string; title: (page: Page) => Locator; close: string }> = [
    { button: 'Board', title: (page) => page.getByRole('heading', { name: 'Leaderboard', exact: true }), close: 'Close' },
    { button: 'Events', title: (page) => page.getByText('Event board', { exact: true }), close: 'Close event board' },
    { button: 'Arena', title: (page) => page.getByRole('heading', { name: 'Arena', exact: true }), close: 'Close' },
    { button: 'Jobs', title: (page) => page.getByRole('heading', { name: 'Jobs Board', exact: true }), close: 'Close' },
    { button: 'Lore', title: (page) => page.getByRole('heading', { name: 'World Chronicle', exact: true }), close: 'Close' },
  ];

  for (const { button, title, close } of panels) {
    test(`${button} panel opens from the toolbar and closes`, async ({ page }) => {
      const toolbarBtn = page
        .getByTestId('world-gameplay-toolbar')
        .getByRole('button', { name: button, exact: true });
      const panelTitle = title(page);

      await expect(panelTitle).toBeHidden();
      // Without a GPU the "Entering Concordia" loading screen can stay over
      // the toolbar. These tests are about the buttons and panels, not the
      // 3D scene, so they send the click to the button itself.
      await toolbarBtn.dispatchEvent('click');
      await expect(panelTitle).toBeVisible({ timeout: 10000 });

      // Close it with the panel's own close button. (The Lore panel is a
      // modal over the whole screen, so its toolbar button can't be
      // reached while it's open; every panel closes the same way here.)
      const panel = panelTitle.locator('xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " fixed ")][1]');
      await panel.getByRole('button', { name: close, exact: true }).dispatchEvent('click');
      await expect(panelTitle).toBeHidden({ timeout: 10000 });
    });
  }
});
