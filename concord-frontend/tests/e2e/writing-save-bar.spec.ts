import { test, expect, type Page } from '@playwright/test';
import { blockUnmockedApi, mockAuthSuccess, corsFulfill } from './_helpers';

/**
 * The Save control in Creative Writing and Poetry used to be a floating
 * button fixed to the viewport's bottom-right, where the site music bar and
 * the install banner covered it (every mouse click on Save failed at
 * 1280/1440/1920). It now lives in an in-flow bar at the top of the composer.
 *
 * Besides whatever site chrome the app shows in test, we inject a fixed
 * bottom bar of our own (music-bar sized, z-50) so the assertion holds even
 * when the app renders no chrome under test.
 */
const WIDTHS = [1280, 1440, 1920, 390] as const;

const LENSES = [
  {
    path: '/lenses/creative-writing',
    saveName: 'Save page',
    open: async (page: Page) => {
      // The Writing home opens on Manuscripts; the quick-page composer is under Quick pages.
      await page.getByRole('tab', { name: 'Quick pages' }).click();
    },
  },
  {
    path: '/lenses/poetry',
    saveName: 'Save poem',
    open: async (page: Page) => {
      await page.getByRole('button', { name: '+ New poem' }).click();
    },
  },
] as const;

async function mockLensApi(page: Page) {
  await page.route('**/api/lens/run', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return corsFulfill(route, { status: 204 });
    const body = (req.postDataJSON() || {}) as { action?: string };
    const result =
      body.action === 'project-list' ? { projects: [], count: 0 }
        : body.action === 'poem-list' ? { poems: [], count: 0 }
          : body.action === 'workshop-list' ? { shares: [] }
            : {};
    return corsFulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, result }),
    });
  });
}

async function injectFixedBottomChrome(page: Page) {
  await page.evaluate(() => {
    const bar = document.createElement('div');
    bar.setAttribute('data-testid', 'e2e-fake-chrome');
    bar.style.cssText = 'position:fixed;left:0;right:0;bottom:0;height:72px;z-index:50;background:#111';
    document.body.appendChild(bar);
  });
}

test.describe('Writing lenses: Save stays reachable', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium', 'viewport geometry is asserted once on desktop chromium');
  });

  for (const lens of LENSES) {
    for (const width of WIDTHS) {
      test(`${lens.path} Save is clickable at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
        await blockUnmockedApi(page);
        await mockAuthSuccess(page);
        await mockLensApi(page);

        await page.goto(lens.path, { waitUntil: 'domcontentloaded' });
        await expect(page).not.toHaveURL(/\/login/);
        await lens.open(page);

        const save = page.getByRole('button', { name: lens.saveName });
        await expect(save).toBeVisible();
        await injectFixedBottomChrome(page);

        const box = await save.boundingBox();
        const viewport = page.viewportSize()!;
        expect(box).not.toBeNull();
        expect(box!.x).toBeGreaterThanOrEqual(0);
        expect(box!.y).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width);
        expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height);

        // Not intersecting the injected fixed bottom bar.
        const chrome = await page.getByTestId('e2e-fake-chrome').boundingBox();
        expect(chrome).not.toBeNull();
        expect(box!.y + box!.height).toBeLessThanOrEqual(chrome!.y);

        // Not inside anything fixed to the viewport.
        const insideFixed = await save.evaluate((el) => {
          for (let n: Element | null = el; n; n = n.parentElement) {
            if (getComputedStyle(n).position === 'fixed') return true;
          }
          return false;
        });
        expect(insideFixed).toBe(false);

        // A real click lands on the button. The trial click waits until the
        // button receives pointer events (the app's boot splash fades out
        // first), then the topmost element at its center must be the button
        // or one of its descendants: nothing of the app's sits over it.
        await save.click({ trial: true });
        const hit = await save.evaluate((el) => {
          const r = el.getBoundingClientRect();
          const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return !!top && (top === el || el.contains(top));
        });
        expect(hit).toBe(true);
      });
    }
  }
});
