import { defineConfig } from '@playwright/test';
import base from './playwright.config';

/**
 * On-demand leak soak (tests/e2e/leak-soak.spec.ts): a real backend, a real fixture
 * account, SOAK_MINUTES per lens. Excluded from the gating playwright.config.ts.
 *
 *   BASE_URL=https://… CONCORD_WALK_MEMBER_USER=… CONCORD_WALK_MEMBER_PASS=… npm run test:e2e:soak
 *
 * Point BASE_URL at a running site: no webServer is started and the route warm-up is
 * skipped. Chromium only, one worker, no retries (a retry would hide a leak).
 */
export default defineConfig({
  ...base,
  testIgnore: undefined,
  testMatch: ['**/leak-soak.spec.ts'],
  globalSetup: undefined,
  webServer: undefined,
  workers: 1,
  retries: 0,
  fullyParallel: false,
  globalTimeout: 6 * 60 * 60 * 1000,
  // CONCORD_WALK_CHROMIUM names a Chromium binary when the pinned Playwright's own
  // browsers aren't installed (same variable as scripts/walk/run-check.mjs).
  projects: [{
    name: 'chromium',
    use: { browserName: 'chromium', ...(process.env.CONCORD_WALK_CHROMIUM ? { launchOptions: { executablePath: process.env.CONCORD_WALK_CHROMIUM } } : {}) },
  }],
});
