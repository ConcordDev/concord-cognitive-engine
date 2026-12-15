// tests/e2e/_helpers.ts
//
// Shared fixtures + helpers for E2E specs.
//
// The big one: mockAuthSuccess() — wires up every endpoint the login flow
// touches so a `successful login redirects` test isn't tripped by the
// `useAuth()` hydration call that fires once the user lands on the
// post-login page (HomeClient → useAuth → GET /api/auth/me).
//
// Without this, tests that mock /api/auth/login alone get into a
// race where the login POST succeeds, the redirect fires, the new page
// calls /api/auth/me, that hits the real backend (unauthenticated in
// CI), returns 401, the auth context redirects back to /login, and the
// `expect(page).not.toHaveURL(/\/login/)` assertion times out at 30s.

import type { APIRequestContext, Page, Route } from '@playwright/test';

// The frontend's own origin under Playwright (see playwright.config.ts's
// `use.baseURL`). Needed below because NEXT_PUBLIC_API_URL is baked into the
// client bundle as an ABSOLUTE cross-origin URL in CI (frontend :3000,
// backend :5050 — see ci.yml's "E2E Core" job); next.config.js's same-origin
// `/api/*` rewrite only helps when the app calls a RELATIVE path, and the
// shared axios instance always calls the absolute NEXT_PUBLIC_API_URL.
const TEST_ORIGIN = process.env.BASE_URL || 'http://localhost:3000';

/**
 * CORS headers matching what the real Express `cors()` middleware
 * (server/middleware/index.js's corsOptions) answers with for a credentialed
 * cross-origin request from the frontend's origin.
 *
 * Root cause this exists to work around: the shared axios instance
 * (lib/api/client.ts) sets a default `Content-Type: application/json` header
 * on EVERY request it makes, GET included — verified empirically, this is
 * NOT one of the CORS-safelisted content-type values, so it forces a real
 * preflight OPTIONS round-trip even for plain reads. When the frontend and
 * backend are on different origins (true in this CI topology), a
 * `page.route()` mock that answers the OPTIONS preflight (or the real
 * request) WITHOUT these headers fails CORS silently: the browser blocks the
 * request as a generic network error, `error.response` is never populated,
 * and the mocked status code/body never reaches the page's JS at all — a
 * mocked 403 reads as a dead network instead of Insufficient permissions,
 * and a mocked 200 never resolves the query, leaving the page stuck on
 * whatever loading/error state it shows while a query is pending/failed.
 * This is invisible for same-origin (local dev, no NEXT_PUBLIC_API_URL) and
 * for the one raw `fetch()` caller in the codebase that sends no custom
 * headers (a simple GET never needs a preflight) — which is exactly why
 * this bug was easy to miss: most mocked calls in this suite go through
 * axios and needed this all along.
 */
function corsHeaders(): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': TEST_ORIGIN,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
    'Access-Control-Allow-Headers':
      'Content-Type,Authorization,X-API-Key,X-Requested-With,X-Session-ID,X-CSRF-Token,X-XSRF-Token,X-Request-ID,Idempotency-Key',
  };
}

/**
 * Fulfill a route, CORS-safe. An OPTIONS preflight always gets a bare 204 +
 * CORS headers (never the real status/body — that's not how preflight
 * works); every other method gets the real status/body PLUS the same CORS
 * headers (still required on the actual response for a credentialed
 * cross-origin request to be readable by the page's JS). Use this — or a
 * local mock helper that delegates to it — for every `page.route()` fulfill
 * in this suite instead of a bare `route.fulfill()`. See corsHeaders()'s doc
 * comment for the mechanism this closes.
 */
export async function corsFulfill(
  route: Route,
  init: { status: number; contentType?: string; body?: string },
) {
  if (route.request().method() === 'OPTIONS') {
    return route.fulfill({ status: 204, headers: corsHeaders() });
  }
  const headers: Record<string, string> = { ...corsHeaders() };
  if (init.contentType) headers['content-type'] = init.contentType;
  return route.fulfill({ status: init.status, headers, body: init.body });
}

/**
 * Catch-all safety net: fulfills EVERY /api/** request with a benign 200 so
 * an endpoint a spec forgot to mock never falls through to the real :5050
 * backend. This matters because a real backend 401 on ANY authenticated
 * fetch trips the axios auto-refresh interceptor (lib/api/client.ts:196-214),
 * which POSTs the REAL /api/auth/refresh; the server rejects the E2E specs'
 * fake `concord_refresh` cookie and CLEARS both auth cookies
 * (server/routes/auth.js:547-557), so every subsequent navigation 307s to
 * /login and the actual assertion (e.g. "Admin access required") never gets
 * a chance to render.
 *
 * Call this BEFORE any endpoint-specific mock (mockAuthSuccess,
 * mockSovereignAuth, denyAdminData, grantAdminData, ...). Playwright invokes
 * page.route() handlers in the REVERSE of their registration order — "the
 * last registered route can always override all the previous ones" per the
 * Playwright docs (route.fallback()) — so whichever handler is registered
 * LAST wins whenever two patterns match the same request. Registering this
 * catch-all first means every later, more-specific mock takes precedence
 * over it, while anything nobody bothered to mock still gets a safe 200
 * instead of hitting the live backend and 401ing.
 */
export async function blockUnmockedApi(page: Page) {
  await page.route('**/api/**', (route) =>
    corsFulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, data: [], items: [], artifacts: [], total: 0 }),
    })
  );
}

export interface AuthMockOptions {
  /** Username surfaced by /api/auth/me. Default: "testuser". */
  username?: string;
  /** Role surfaced by /api/auth/me. Default: "user". */
  role?: string;
  /**
   * Permission scopes surfaced by /api/auth/me (useAuth reads `user.scopes`).
   * Default: []. Admin/operator surfaces gate server-side, but a complete
   * elevated user payload keeps any client-side scope check honest too.
   */
  scopes?: string[];
  /** Spark/CC balance surfaced by various wallet probes. Default: 0. */
  walletBalance?: number;
}

/**
 * Mark the first-run overlays (onboarding wizard, first-win, arrival,
 * cookie notice) as already seen, before any page script runs. Each is a
 * full-screen layer that would otherwise sit over the page and take the
 * clicks a spec makes. addInitScript persists across navigations.
 */
export async function dismissFirstRunOverlays(page: Page) {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('concord-onboarding-completed', 'true');
      localStorage.setItem('concord_first_win_dismissed', 'true');
      localStorage.setItem('concord_arrival_seen', 'true');
      localStorage.setItem('concord_cookie_consent', 'accepted');
      localStorage.setItem('world_lens_visited', '1');
      localStorage.setItem('concord_entered', 'true');
      // The world lens's one-time intro cinematic covers the whole screen.
      localStorage.setItem('concordia:tutorial:cinematic-seen', '1');
    } catch { /* private mode */ }
  });
}

/**
 * Mock the full auth-success path so `successful login redirects` and
 * `multiple protected routes redirect to login` style assertions don't
 * time out on the post-redirect /api/auth/me hydration.
 *
 * Usage:
 *   import { mockAuthSuccess } from './_helpers';
 *   test('foo', async ({ page }) => {
 *     await mockAuthSuccess(page);
 *     // ... the rest of your test
 *   });
 */
export async function mockAuthSuccess(page: Page, opts: AuthMockOptions = {}) {
  const { username = 'testuser', role = 'user', scopes = [], walletBalance = 0 } = opts;
  const userId = `usr_${username}`;

  // THE load-bearing line (root cause of the 9 deterministic E2E failures):
  // middleware.ts gates every non-public path on the concord_auth/concord_refresh
  // COOKIE — a server-side check on the document request that page.route() API
  // mocks can never intercept. Without it, every /lenses/* navigation 307s to
  // /login before the page mounts ("Admin access required" never renders; the
  // NEC-Calculators click burns the full 120s actionTimeout). Mirrors the
  // explicit-cookie pattern the passing middleware spec uses (auth.spec.ts).
  await page.context().addCookies([
    { name: 'concord_refresh', value: 'e2e-mock-refresh-token', domain: 'localhost', path: '/' },
  ]);

  // Pre-dismiss the first-run overlays BEFORE any page script runs. The
  // OnboardingWizard renders a full-screen `fixed inset-0 z-50 bg-black/80`
  // modal whenever `concord-onboarding-completed` is unset (and its
  // /api/onboarding/wizard-status probe doesn't say completed) — for a
  // freshly-"logged-in" mock user that's always, so the modal COVERS the
  // page and intercepts every click / hides content the spec asserts on
  // (NEC-calculator tab clicks timed out at 120s; "Admin access required"
  // read as not-visible underneath it). FirstWinWizard + CookieConsent are
  // the same class of overlay. addInitScript persists across navigations.
  await dismissFirstRunOverlays(page);
  // Belt-and-suspenders for the OnboardingWizard server probe.
  await page.route('**/api/onboarding/wizard-status', (route) =>
    corsFulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, completed: true }),
    })
  );

  // Root-cause fix for the E2E mock leak: the axios interceptor
  // (lib/api/client.ts:196-214) auto-POSTs the REAL /api/auth/refresh on any
  // unmocked 401. The real server rejects our fake `concord_refresh` cookie
  // and CLEARS both auth cookies (server/routes/auth.js:547-557), which
  // 307s every subsequent navigation to /login. Mocking refresh to a benign
  // 200 means that destructive real-refresh path can never fire in a mocked
  // session, no matter which background probe triggers it.
  await page.route('**/api/auth/refresh', (route) =>
    corsFulfill(route, { status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
  );

  // CSRF token — fired before login + after login by app/login/page.tsx
  await page.route('**/api/auth/csrf-token', (route) =>
    corsFulfill(route, { status: 200, contentType: 'application/json', body: JSON.stringify({ token: 'mock-csrf' }) })
  );

  // Login POST — returns ok so the redirect fires
  await page.route('**/api/auth/login', (route) =>
    corsFulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, userId }),
    })
  );

  // Hydration: useAuth() calls /api/auth/me on every authed page mount.
  // Returning a real-shape user payload keeps the auth context happy and
  // prevents the redirect-back-to-/login loop that times out the test.
  await page.route('**/api/auth/me', (route) =>
    corsFulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        user: {
          id: userId,
          username,
          role,
          scopes,
          email: `${username}@test.local`,
          createdAt: new Date().toISOString(),
        },
      }),
    })
  );

  // Wallet probe — Topbar / FirstWinWizard often call this to render the
  // balance pill; failing it is non-fatal but adds 1-3s of XHR-retry
  // latency to every page mount.
  await page.route('**/api/economic/wallet/balance', (route) =>
    corsFulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, balance: walletBalance, sparks: walletBalance }),
    })
  );

  // Root-cause fix (2026-09-11) for the "navigate to /lenses/* then
  // redirected to /login mid-test" class of E2E Core failure (navigation
  // Topbar-menu spec + wallet-journey spec both hit this): EVERY lens's
  // initial data load goes through `lensRun()` (lib/api/client.ts), which
  // is a POST to /api/lens/run regardless of whether the macro itself is a
  // read or a write — this endpoint was the one major gap in this helper's
  // otherwise-comprehensive mock coverage. Unmocked, it hits the REAL
  // backend (E2E Core boots one — see ci.yml's E2E Core job) with this
  // mock's fake `concord_refresh` cookie, which the real server correctly
  // rejects as invalid → 401. Because it's a POST (not a GET), the axios
  // interceptor's "don't redirect on background GET fetches" carve-out
  // (lib/api/client.ts) does NOT apply, so after the mocked
  // /api/auth/refresh "succeeds" (200, but grants no real new cookie) and
  // the replayed request 401s again, the interceptor hard-navigates to
  // /login — killing whatever lens the test was on. A generic honest-empty
  // envelope is enough for chrome-level tests (Topbar/Sidebar/menu
  // presence) that don't assert on real lens data; a test that DOES need
  // real macro output should add its own more specific `page.route` for
  // that call, which still overrides this one (Playwright matches routes
  // last-registered-first).
  await page.route('**/api/lens/run', (route) =>
    corsFulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, result: { ok: true, result: {} } }),
    })
  );

  // Same root cause as /api/lens/run above, different endpoint: the chat
  // lens (ScheduledTasksPanel / initiative-engine calls / emergent-pipeline
  // helpers in lib/api/client.ts) POSTs to /api/macros/run — a second,
  // distinct macro-dispatch RPC that isn't just a variant path of
  // /api/lens/run. Confirmed via a real Playwright trace: with only
  // /api/lens/run mocked, `POST /api/macros/run` still reached the real
  // backend and 401'd, which is what was still killing the Topbar
  // user-menu-click spec (`/api/lens/run` alone fixed the 404 page and
  // wallet-journey specs, not this one) — the redirect trigger is a POST,
  // same mechanism as the comment above.
  await page.route('**/api/macros/run', (route) =>
    corsFulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, result: {} }),
    })
  );
}

/**
 * Grant the admin/operator data surface (the inverse of the 403 gate the
 * admin-gated-lenses spec exercises).
 *
 * The operator lenses (ops-telemetry, admin, psyops, crisis-ops, …) render
 * their controls only when the FIRST admin data probe returns 2xx; a 403 flips
 * them to the friendly <AdminRequiredState> gate. The gate is purely
 * response-driven — there is NO client-side role check hiding the controls —
 * so to walk an ELEVATED user THROUGH the controls we 200-mock the admin data
 * endpoints + the sovereignty status probe. Call AFTER mockSovereignAuth (or
 * mockAuthSuccess with an elevated role) so the identity + the data agree.
 */
export async function grantAdminData(page: Page) {
  const ok = (body: unknown) => (route: Route) =>
    corsFulfill(route, { status: 200, contentType: 'application/json', body: JSON.stringify(body) });

  // Sovereignty controls (use70Lock → /api/sovereignty/status). Shape mirrors
  // hooks/use70Lock.ts SovereigntyStatus: lockPercentage, invariants[], etc.
  await page.route('**/api/sovereignty/status', ok({
    ok: true,
    lockPercentage: 72,
    isHealthy: true,
    lastAudit: new Date().toISOString(),
    invariants: [
      { id: 'royalty_cap', name: 'Royalty cap ≤ 30%', status: 'enforced' },
      { id: 'withdrawal_hold', name: '48h withdrawal hold', status: 'enforced' },
      { id: 'personal_dtu_leak', name: 'Personal DTUs never leak', status: 'enforced' },
    ],
  }));
  await page.route('**/api/sovereignty/audit', ok({ ok: true, lockPercentage: 72 }));

  // Generic admin data — a permissive 200 keeps the operator lenses off the
  // 403 gate. Individual specs still override specific endpoints with richer
  // fixtures (backup/CDN widgets do this) — later route() wins in Playwright.
  await page.route('**/api/admin/**', ok({ ok: true }));
  await page.route('**/api/guidance/**', ok({ ok: true, items: [] }));
  await page.route('**/api/perf/**', ok({ ok: true, samples: [] }));
  await page.route('**/api/events**', ok({ ok: true, events: [] }));
  // Generic lens-data (useLensData → GET /api/lens/:domain). Lens pages gate
  // their main render on this query's isLoading; without a mock it hangs on a
  // dead backend and the page is stuck on a spinner (e.g. /lenses/lock's
  // historyLoading gate). Empty items resolve the query so the controls render.
  await page.route('**/api/lens/**', ok({ ok: true, items: [] }));
}

/**
 * Sign in as an elevated (sovereign + admin + operator) user AND grant the
 * admin data surface — the one call an admin/sovereign walkthrough needs.
 * Keeps the non-admin 403-gate path (mockAuthSuccess role:'user') untouched.
 */
export async function mockSovereignAuth(page: Page, opts: AuthMockOptions = {}) {
  await mockAuthSuccess(page, {
    username: 'sovereign',
    role: 'sovereign',
    scopes: ['admin', 'operator', 'sovereign'],
    ...opts,
  });
  await grantAdminData(page);
}

/**
 * Mock the /api/auth/me hydration to return UNAUTHENTICATED so that
 * `protected route redirects to login` style assertions resolve quickly
 * instead of waiting for a real backend 401.
 */
export async function mockAuthUnauthenticated(page: Page) {
  await page.route('**/api/auth/me', (route) =>
    corsFulfill(route, {
      status: 401,
      contentType: 'application/json',
      body: JSON.stringify({ ok: false, error: 'unauthenticated' }),
    })
  );
}

/**
 * Navigate and wait out post-navigation hydration before probing the DOM.
 *
 * The Core specs probe with `if (await el.isVisible()) { await el.click() }`.
 * When `.click()` lands mid-hydration the element detaches and the click
 * burns the full 60s action timeout — which, ×retry across several specs,
 * pushes the whole E2E Core job past its 25-min budget (observed: the job
 * gets cancelled before finishing). Settling the network first — capped,
 * since the app holds websockets open so 'networkidle' never fully
 * settles — makes the probe race-free.
 *
 * No error-swallowing: a genuinely broken interaction still throws and
 * fails the spec. Pair with a bounded `.click({ timeout })` at call sites
 * so a stuck interaction fails fast instead of eating the job budget.
 */
export async function gotoStable(page: Page, path: string) {
  const response = await page.goto(path);
  await page.waitForLoadState('domcontentloaded').catch(() => {});
  await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
  return response;
}

// ── Real sessions ────────────────────────────────────────────────────────
// Moved here from playthrough.spec.ts so other specs can sign in as a real
// user instead of a mocked one.

// Force IPv4. playwright's `request` (undici) can resolve `localhost` to
// the IPv6 `::1` on a GitHub runner; the server's dual-stack listen
// socket is reachable in theory, but the runner's IPv6 path is flaky and
// the connection then HANGS to the action timeout instead of failing
// fast. `127.0.0.1` removes the ambiguity. (Same fix as
// tests/e2e-infra/auth.setup.ts.)
const BACKEND = (process.env.CONCORD_API_BASE || 'http://localhost:5050')
  .replace(/\/$/, '')
  .replace('//localhost:', '//127.0.0.1:');

/** POST with bounded retries — a single unbounded request.post burns the
 *  whole action timeout on one transient hang; 3 attempts at 20s each
 *  with a short backoff recovers from a momentary hiccup and fails fast
 *  with a clear error otherwise. */
async function postWithRetry(
  request: APIRequestContext,
  url: string,
  opts: Parameters<APIRequestContext['post']>[1],
) {
  let lastErr: unknown = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      return await request.post(url, { timeout: 20_000, ...opts });
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 2_000 * attempt));
    }
  }
  throw new Error(`POST ${url} failed after 3 attempts: ${String(lastErr)}`);
}

/** Register + log in a fresh test user against the real backend, return
 *  the session cookies for the page context to replay. The frontend's middleware checks
 *  concord_auth / concord_refresh cookies; the backend's bot timing
 *  check rejects forms submitted in < 2s of "load", so we wait. */
export async function makeTestSession(request: APIRequestContext): Promise<{ cookies: { name: string; value: string; domain: string; path: string }[] }> {
  // A fresh password per run: these are throwaway accounts on the CI
  // backend, so no fixed credential needs to live in the source.
  const password = `Smoke-${Math.random().toString(36).slice(2, 10)}-Pw9!`;

  // Register is NOT safe to retry with the same payload: postWithRetry only
  // retries on a thrown (network/timeout) exception, not on an HTTP-level
  // response — so a retry only ever fires when the client didn't get a
  // response, not when it got a real failure. If the first attempt actually
  // succeeded server-side but the client-side promise timed out (plausible
  // under CI resource contention), a retry with the SAME username
  // legitimately 409s ("Username taken") on an account we ourselves just
  // created — that's not a real failure, it's the retry racing its own
  // prior success. Regenerating a fresh username+email on every attempt
  // sidesteps the whole class of problem instead of trying to special-case
  // "was that 409 actually us."
  let registerRes: Awaited<ReturnType<typeof postWithRetry>> | null = null;
  let email = '';
  for (let attempt = 1; attempt <= 3; attempt++) {
    // Date.now() alone collides: mode:'parallel' fires every per-world
    // beforeAll near-simultaneously, so two worlds can stamp the identical
    // millisecond and register the same username. A random suffix makes
    // each attempt's username unique regardless of timing.
    const uniq = `smoke_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    email = `${uniq}@concord-smoke.test`;
    const loadedAt = Date.now() - 3_500; // satisfy the 2s timing check.
    registerRes = await postWithRetry(request, `${BACKEND}/api/auth/register`, {
      data: { username: uniq, email, password, dateOfBirth: '1990-01-01', _t: loadedAt },
      headers: { 'content-type': 'application/json' },
    });
    if (registerRes.ok() || registerRes.status() !== 409) break;
  }
  if (!registerRes || !registerRes.ok()) {
    throw new Error(`Register failed: status=${registerRes?.status()} body=${await registerRes?.text()}`);
  }
  const loginRes = await postWithRetry(request, `${BACKEND}/api/auth/login`, {
    data: { email, password },
    headers: { 'content-type': 'application/json' },
  });
  const headers = loginRes.headers();
  // Backend returns Set-Cookie; we re-parse to set on the browser ctx.
  const rawCookies = (loginRes.headersArray() as Array<{ name: string; value: string }>)
    .filter((h) => h.name.toLowerCase() === 'set-cookie')
    .map((h) => h.value);
  if (rawCookies.length === 0) {
    throw new Error(`No Set-Cookie on /api/auth/login. status=${loginRes.status()} headers=${JSON.stringify(headers)}`);
  }
  const cookies = rawCookies.map((raw) => {
    const [pair] = raw.split(';');
    const [name, value] = pair.split('=');
    return { name: name.trim(), value: value?.trim() ?? '', domain: 'localhost', path: '/' };
  });
  return { cookies };
}
