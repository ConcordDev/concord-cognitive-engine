import { test, expect, type Page } from '@playwright/test';
import { blockUnmockedApi, mockAuthSuccess, corsFulfill } from './_helpers';

/**
 * The Galley (Writing restyle). At every width the binder, the manuscript
 * sheet, the inspector and the save bar must not overlap each other; at 1280
 * the manuscript column is at least 560px wide; and focus mode covers all
 * site chrome (sidebar rail, top bar, music bar) until Escape.
 */
const WIDTHS = [390, 1280, 1440, 1920] as const;

const SCENE = {
  id: 's1', projectId: 'm1', chapterId: 'c1', title: 'Arrival', synopsis: 'A stranger comes ashore',
  status: 'draft', content: 'Marta reached the lighthouse at dusk. She knocked twice and waited.',
  wordCount: 12, povCharacterId: null, order: 0, threadIds: [],
};

async function mockLensApi(page: Page) {
  await page.route('**/api/lens/run', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return corsFulfill(route, { status: 204 });
    const body = (req.postDataJSON() || {}) as { action?: string };
    let result: unknown = {};
    switch (body.action) {
      case 'project-list':
        result = { projects: [{ id: 'm1', title: 'The Glass Tower', genre: 'fiction', targetWords: 0, wordCount: 12 }], count: 1 };
        break;
      case 'project-dashboard':
        result = { title: 'The Glass Tower', wordCount: 12, targetWords: 0, chapters: 1, scenes: 1, characters: 0, threads: 0, byStatus: {} };
        break;
      case 'project-get':
        result = { project: { id: 'm1', title: 'The Glass Tower' }, chapters: [{ id: 'c1', title: 'One', order: 0 }], scenes: [SCENE], characters: [], threads: [] };
        break;
      case 'thread-list': result = { threads: [] }; break;
      case 'snapshot-list': result = { snapshots: [] }; break;
      case 'scene-comment-list': result = { comments: [] }; break;
      default: result = {};
    }
    return corsFulfill(route, { status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, result }) });
  });
}

type Box = { x: number; y: number; width: number; height: number };
const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;

async function openScene(page: Page) {
  await page.goto('/lenses/creative-writing', { waitUntil: 'domcontentloaded' });
  await expect(page).not.toHaveURL(/\/login/);
  const scene = page.getByRole('button', { name: /Arrival/ }).first();
  if ((page.viewportSize()?.width ?? 1280) < 1024) {
    // Below 1024 px the binder is a closed bottom sheet: a phone user opens it
    // from the page first, picks the scene, and the sheet closes again.
    const open = page.getByRole('button', { name: 'Open the binder' });
    await open.click({ trial: true }); // waits out the boot splash
    await open.click();
    await scene.click();
    await expect(page.getByTestId('gl-binder')).toBeHidden();
  } else {
    await scene.click({ trial: true }); // waits out the boot splash
    await scene.click();
  }
  await expect(page.getByLabel('Scene text')).toBeVisible();
}

test.describe('Writing: The Galley layout', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium', 'viewport geometry is asserted once on desktop chromium');
  });

  for (const width of WIDTHS) {
    test(`no overlap between binder, manuscript, inspector and save bar at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await blockUnmockedApi(page);
      await mockAuthSuccess(page);
      await mockLensApi(page);
      await openScene(page);

      const regions: Record<string, Box> = {};
      const targets: Record<string, string> = {
        binder: 'gl-binder', manuscript: 'gl-sheet', inspector: 'gl-inspector', saveBar: 'gl-binder-bar',
      };
      for (const [name, testId] of Object.entries(targets)) {
        const loc = page.getByTestId(testId);
        if (await loc.isVisible()) {
          const box = await loc.boundingBox();
          expect(box, name).not.toBeNull();
          regions[name] = box!;
        }
      }
      // The page and its save bar are always on screen; at 390 the binder and
      // inspector are closed sheets, so they are not visible and not compared.
      expect(regions.manuscript).toBeDefined();
      expect(regions.saveBar).toBeDefined();
      if (width >= 1280) {
        expect(regions.binder).toBeDefined();
        expect(regions.inspector).toBeDefined();
      } else if (width === 390) {
        expect(regions.binder).toBeUndefined();
        expect(regions.inspector).toBeUndefined();
      }
      const names = Object.keys(regions);
      for (let i = 0; i < names.length; i += 1) {
        for (let j = i + 1; j < names.length; j += 1) {
          expect(overlaps(regions[names[i]], regions[names[j]]), `${names[i]} overlaps ${names[j]} at ${width}px`).toBe(false);
        }
      }
      for (const [name, box] of Object.entries(regions)) {
        expect(box.x, name).toBeGreaterThanOrEqual(-0.5);
        expect(box.x + box.width, `${name} inside viewport width`).toBeLessThanOrEqual(width + 0.5);
      }
      if (width === 1280) {
        expect(regions.manuscript.width).toBeGreaterThanOrEqual(560);
        expect(regions.binder.width).toBeCloseTo(260, 0);
        expect(regions.inspector.width).toBeCloseTo(320, 0);
      }
      await page.screenshot({ path: testInfo.outputPath(`galley-${width}.png`), fullPage: false });
    });
  }

  test('390px: the binder and inspector open as bottom sheets over the page and close again', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await blockUnmockedApi(page);
    await mockAuthSuccess(page);
    await mockLensApi(page);
    await openScene(page);
    await page.getByRole('button', { name: 'Inspector', exact: true }).click();
    const inspector = page.getByTestId('gl-inspector');
    await expect(inspector).toBeVisible();
    // The sheet slides up (180 ms); measure once it has come to rest on screen.
    await expect.poll(async () => {
      const b = await inspector.boundingBox();
      return b ? Math.round(b.y + b.height) : Infinity;
    }).toBeLessThanOrEqual(845);
    const box = (await inspector.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390.5);
    expect(box.y + box.height).toBeLessThanOrEqual(844.5);
    // Nothing of the site's (e.g. the floating help button) sits over the
    // sheet's own controls while it is open.
    const snap = page.getByRole('button', { name: 'Snapshot' });
    await snap.click({ trial: true });
    await page.screenshot({ path: testInfo.outputPath('galley-390-inspector-sheet.png') });
    await page.keyboard.press('Escape');
    await expect(inspector).toBeHidden();
  });

  test('focus mode covers the site chrome and Escape leaves it', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await blockUnmockedApi(page);
    await mockAuthSuccess(page);
    await mockLensApi(page);
    await openScene(page);
    await page.evaluate(() => {
      const bar = document.createElement('div');
      bar.setAttribute('data-testid', 'e2e-fake-chrome');
      bar.style.cssText = 'position:fixed;left:0;right:0;bottom:0;height:72px;z-index:50;background:#111';
      document.body.appendChild(bar);
    });
    await page.getByTestId('writing-focus-enter').click();
    const overlay = page.getByTestId('writing-focus-overlay');
    await expect(overlay).toBeVisible();
    const box = (await overlay.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(1279);
    expect(box.height).toBeGreaterThanOrEqual(899);
    // Whatever sits at the sidebar rail, the top bar and the bottom bar is the overlay.
    const topmostInside = (x: number, y: number) => page.evaluate(([px, py]) => {
      const el = document.elementFromPoint(px, py);
      return !!el && !!el.closest('[data-testid="writing-focus-overlay"]');
    }, [x, y]);
    expect(await topmostInside(20, 300)).toBe(true);
    expect(await topmostInside(640, 10)).toBe(true);
    expect(await topmostInside(640, 880)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath('galley-focus-1280.png') });
    await page.keyboard.press('Escape');
    await expect(overlay).toBeHidden();
    await expect(page.getByLabel('Scene text')).toHaveValue(/lighthouse at dusk/);
  });
});
