/**
 * Leak soak: hold a signed-in lens open for a long time and fail if its memory grows.
 *
 * Not part of the gating suite (excluded in playwright.config.ts; run with
 * `npm run test:e2e:soak`). It needs a real backend and a real account, and it takes
 * SOAK_MINUTES per lens. Every SOAK_SAMPLE_MIN it forces GC twice through CDP and records
 * post-GC JS heap, DOM nodes and JS listeners; lib/soak/leak-verdict.ts decides.
 *
 * Env:
 *   BASE_URL                                     site under test (default http://localhost:3000)
 *   CONCORD_WALK_MEMBER_USER / _PASS             a fixture account (same as the check specs)
 *   SOAK_LENSES      comma list (default code,chat,feed)
 *   SOAK_MINUTES     per lens (default 30)
 *   SOAK_SAMPLE_MIN  minutes between samples (default 2)
 *   SOAK_MAX_MB_PER_MIN  heap slope limit after warm-up (default 0.1)
 *   SOAK_HIDDEN=1    report the tab as hidden after load (what a background tab sees)
 * Writes test-results/leak-soak/<lens>.json with every sample and the verdict.
 *
 * Chromium only: the samples come from the DevTools protocol.
 */
import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { leakVerdict, DEFAULT_LIMITS, type SoakSample } from '@/lib/soak/leak-verdict';

const BASE = process.env.BASE_URL || 'http://localhost:3000';
const USER = process.env.CONCORD_WALK_MEMBER_USER;
const PASS = process.env.CONCORD_WALK_MEMBER_PASS;
const LENSES = (process.env.SOAK_LENSES || 'code,chat,feed').split(',').map((s) => s.trim()).filter(Boolean);
const MINUTES = Number(process.env.SOAK_MINUTES || 30);
const SAMPLE_MIN = Number(process.env.SOAK_SAMPLE_MIN || 2);
const LIMITS = { ...DEFAULT_LIMITS, maxHeapMBPerMin: Number(process.env.SOAK_MAX_MB_PER_MIN || DEFAULT_LIMITS.maxHeapMBPerMin) };

test.describe.configure({ mode: 'serial' });

async function signIn(page: Page) {
  const who = USER!.includes('@') ? { email: USER } : { username: USER };
  const r = await page.context().request.post(`${BASE}/api/auth/login`, { data: { ...who, password: PASS }, failOnStatusCode: false });
  expect(r.status(), 'sign-in').toBeLessThan(400);
}

for (const lens of LENSES) {
  test(`soak /lenses/${lens} for ${MINUTES} min (signed in)`, async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'samples come from the DevTools protocol');
    test.skip(!USER || !PASS, 'set CONCORD_WALK_MEMBER_USER / CONCORD_WALK_MEMBER_PASS (a fixture account)');
    test.setTimeout((MINUTES + 5) * 60_000);

    await page.addInitScript(() => { try { localStorage.setItem('concord_cookie_consent', 'accepted'); } catch { /* storage blocked */ } });
    await signIn(page);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Performance.enable');
    await page.goto(`${BASE}/lenses/${lens}`, { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 30_000 }).catch(() => {});
    if (process.env.SOAK_HIDDEN === '1') {
      await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
        document.dispatchEvent(new Event('visibilitychange'));
      });
    }

    const samples: SoakSample[] = [];
    const t0 = Date.now();
    for (;;) {
      await cdp.send('HeapProfiler.collectGarbage');
      await cdp.send('HeapProfiler.collectGarbage');
      const metrics = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
      const dom = await cdp.send('Memory.getDOMCounters');
      samples.push({ min: (Date.now() - t0) / 60_000, heapMB: metrics.JSHeapUsedSize / 1048576, nodes: dom.nodes, listeners: dom.jsEventListeners });
      if (Date.now() - t0 >= MINUTES * 60_000) break;
      await page.waitForTimeout(SAMPLE_MIN * 60_000);
    }

    const verdict = leakVerdict(samples, LIMITS);
    const out = path.join('test-results', 'leak-soak');
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, `${lens}.json`), JSON.stringify({ lens, base: BASE, hidden: process.env.SOAK_HIDDEN === '1', limits: LIMITS, verdict, samples }, null, 2));
    expect(verdict.reasons, `${lens}: ${verdict.reasons.join('; ')}`).toEqual([]);
  });
}
