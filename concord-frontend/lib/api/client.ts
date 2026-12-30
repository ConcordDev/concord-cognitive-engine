import { isPublicPagePath } from '@/lib/public-pages';
import axios, { AxiosInstance, AxiosError, InternalAxiosRequestConfig } from 'axios';
import { updateClockOffset } from '../offline/db';
import { useUIStore } from '@/store/ui';
import { fromAxiosError } from '@/lib/errors';
import { getApiBase } from './base';
import { isHandlerDefectRefusal, refusalToastMessage } from './lens-refusal';
import { clearServerBusy, isServiceOverloadedPayload, noteServerBusy } from '@/lib/realtime/server-busy';
import { createRestartWindow, isRestartFailure, type RestartWindow } from './restart-window';
import {
  GUEST_BLOCKED_MESSAGE,
  GuestActionBlocked,
  isGuestActionBlocked,
  isAccountOnlyRead,
  isGuestMode,
  lensRunAllowedForGuest,
  openGuestAuth,
  hasUserActivation,
} from '@/lib/guest-bridge';
import { currentReturnTo } from '@/lib/return-to';

export { GuestActionBlocked, isGuestActionBlocked } from '@/lib/guest-bridge';
import type {
  CreateDTURequest,
  UpdateDTURequest,
  ChatRequest,
  VoteRequest,
  CredibilityRequest,
  ForgeManualRequest,
  ForgeHybridRequest,
  ForgeAutoRequest,
  ForgeFromSourceRequest,
  GraphQueryRequest,
  GraphVisualParams,
  GraphForceParams,
  PersonaSpeakRequest,
  PersonaAnimateRequest,
  PluginSubmitRequest,
  PluginInstallRequest,
  PluginReviewRequest,
  CreateWebhookRequest,
  CreateAutomationRequest,
  LoginRequest,
  RegisterRequest,
  CreateApiKeyRequest,
} from './generated-types';

const BASE_URL = getApiBase();

/**
 * FE-004: Runtime validation of API base URL.
 * Warns visibly when the app is running against localhost in a non-localhost context,
 * which usually indicates a missing NEXT_PUBLIC_API_URL in production.
 */
if (typeof window !== 'undefined') {
  const isLocalhost = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
  const apiPointsToLocalhost = BASE_URL.includes('localhost') || BASE_URL.includes('127.0.0.1');

  if (!isLocalhost && apiPointsToLocalhost) {
    console.warn(
      '[Concord] API base URL points to localhost but app is running on %s. ' +
      'Set NEXT_PUBLIC_API_URL to your production backend. Current value: %s',
      window.location.hostname,
      BASE_URL
    );
  }
}

/**
 * A request nobody is waiting on (an autosave, a file upload in the
 * background). The caller owns its retries and shows its own status, so the
 * client sends X-Concord-Background (the server sheds it before anyone's
 * interactive work), does not retry it here, and raises no toast or busy banner.
 */
declare module 'axios' {
  interface AxiosRequestConfig {
    concordBackground?: boolean;
    /** The caller shows this request's refusal next to the control; no global toast. */
    inlineError?: boolean;
  }
}

/** True when the request was sent with `concordBackground`. */
export function isBackgroundRequest(config: { concordBackground?: boolean } | undefined | null): boolean {
  return config?.concordBackground === true;
}

// Create axios instance with defaults
// SECURITY: withCredentials ensures httpOnly cookies are sent with requests
export const api: AxiosInstance = axios.create({
  baseURL: BASE_URL,
  // @env-config-ok: 120s matches the nginx/proxy ceiling (default.conf) so the
  // client never aborts a slow non-streaming LLM route (council/research/agent)
  // BEFORE the proxy would — the old 30s cut those off with a false "Something
  // went wrong" while the backend was still working. Compute is local Ollama, so
  // there's no cost reason to cap tight; a genuinely-hung request still fails
  // VISIBLY at 120s (never silently), and streaming routes emit tokens early and
  // are unaffected. Per-call `timeout` overrides remain available for outliers.
  timeout: 120000,
  headers: {
    'Content-Type': 'application/json',
  },
  withCredentials: true, // SECURITY: Include cookies in cross-origin requests
});

// ---- Auth-refresh single-flight + failure cooldown ------------------------
//
// The 401 interceptor below auto-refreshes an expired access cookie. Its
// `_authRetried` guard is stored on the REQUEST CONFIG, which makes it a
// per-request guard, not a global one: every new request that 401s arrives
// with a fresh config and therefore fires its OWN `POST /api/auth/refresh`.
//
// That is correct for the case it was written for (one expired access cookie,
// a valid refresh cookie behind it). It is wrong for the LOGGED-OUT case,
// where there is no refresh cookie at all, so every refresh is guaranteed to
// fail and the app keeps asking anyway. Measured on a real logged-out tab
// (2026-07-25): 11 refresh attempts in 8 minutes, one per background poller
// that happened to 401, with no memory that the previous one had just failed.
//
// The server's `authRateLimiter` allows 5 FAILED auth attempts per 15 minutes
// (`skipSuccessfulRequests: true`), so attempts 6+ return 429 — and because
// the logged-out browser is also on the 30-req/min anonymous bucket, the
// wasted traffic pushed unrelated reads (`/api/system/health`,
// `/api/events/paginated`) into 429 as well. Net effect: a tab left sitting on
// the login page rate-limits ITSELF, and a user who returns to it meets a
// limit the app inflicted on its own behalf. The server was behaving
// correctly throughout; the client was the fault.
//
// Two guards, both standard:
//   1. SINGLE-FLIGHT — concurrent 401s await one shared refresh instead of
//      starting N. Fixes the burst.
//   2. FAILURE COOLDOWN — after a refresh fails, suppress further attempts for
//      a window. Fixes the steady drip, which is the half that actually
//      exhausts a 15-minute budget.
//
// Any 2xx clears the cooldown (see the success interceptor), so a real login
// immediately restores normal refresh behaviour — the cooldown can never
// strand a session that has genuinely come back.
const REFRESH_FAIL_COOLDOWN_MS = 60_000;
let _refreshInFlight: Promise<unknown> | null = null;
let _refreshBlockedUntil = 0;

// Debounce for the "session expired" toast on background GET 401s: only fire
// once every 30s so N concurrent pollers don't spam the user.
const SESSION_EXPIRED_TOAST_DEBOUNCE_MS = 30_000;
let _sessionExpiredToastShownUntil = 0;

/** Test seam + login hook: forget that refresh was failing. */
export function clearAuthRefreshBackoff(): void {
  _refreshBlockedUntil = 0;
}

/** Introspection for tests — never used to make control-flow decisions. */
export function _authRefreshState() {
  return { blockedUntil: _refreshBlockedUntil, inFlight: _refreshInFlight !== null };
}

// ---- Global read-poll backoff on 429 ---------------------------------------
//
// The auth-refresh storm above (fixed 2026-07-25) was one instance of a
// broader gap: ~255 frontend files run their own independent setInterval/
// POLL_MS background poller (HUDs, presence, guidance, notifications, world
// feeds — one lens alone can have a dozen mounted at once), and NONE of them
// back off when the server 429s. The 429 handler below only logged a
// console.warn and showed a toast — it never told any poller to slow down.
//
// That matters specifically for whichever bucket a given request lands in
// (server.js's unauthRateLimiter: 30 req/min per IP for anyone not
// authenticated — e.g. a cookie not attaching cross-origin, an expired
// session, or a `land_claims.claim`-style per-macro limiter as low as 4-6/
// min). Once ANY bucket is exhausted, every poller sharing it keeps firing
// on its own schedule, keeps getting 429'd, and keeps re-triggering the
// (throttled) error toast — a self-sustaining storm with no exit, which is
// exactly "every button on the frontend throws too-many-requests errors."
//
// Fix: a single shared "back off reads" signal, set from the 429 response
// handler and checked by the request interceptor for GET requests only.
// GETs are safe to silently skip during backoff (the next poll tick tries
// again for free); user-initiated mutations (POST/PUT/PATCH/DELETE) are
// deliberately still sent through — a genuinely rate-limited write still
// fails honestly with the existing 429 toast, it's just no longer competing
// with a background-poll storm for the same bucket.
const DEFAULT_READ_BACKOFF_MS = 15_000;
let _globalReadBackoffUntil = 0;

function _noteRateLimited(error: AxiosError): void {
  const data = error.response?.data as { retryAfter?: number } | undefined;
  const headerRetryAfter = error.response?.headers?.['retry-after'];
  const retryAfterS =
    (typeof data?.retryAfter === 'number' && data.retryAfter > 0 ? data.retryAfter : undefined) ??
    (headerRetryAfter ? Number(headerRetryAfter) : undefined);
  const backoffMs = Number.isFinite(retryAfterS) && (retryAfterS as number) > 0
    ? (retryAfterS as number) * 1000
    : DEFAULT_READ_BACKOFF_MS;
  _globalReadBackoffUntil = Math.max(_globalReadBackoffUntil, Date.now() + backoffMs);
}

/** Introspection for tests — never used to make control-flow decisions. */
export function _readBackoffState() {
  return { blockedUntil: _globalReadBackoffUntil, active: Date.now() < _globalReadBackoffUntil };
}

/**
 * Refresh the session at most once concurrently, and not at all while a recent
 * failure is still cooling down. Rejects (rather than silently resolving) when
 * suppressed, so the caller takes its existing "refresh failed" branch — the
 * user-visible behaviour is unchanged, only the request volume drops.
 */
export async function attemptTokenRefresh(): Promise<unknown> {
  if (Date.now() < _refreshBlockedUntil) {
    throw new Error('auth_refresh_cooling_down');
  }
  if (_refreshInFlight) return _refreshInFlight;

  _refreshInFlight = api
    .post('/api/auth/refresh')
    .then((res) => {
      _refreshBlockedUntil = 0;
      return res;
    })
    .catch((err) => {
      _refreshBlockedUntil = Date.now() + REFRESH_FAIL_COOLDOWN_MS;
      throw err;
    })
    .finally(() => {
      _refreshInFlight = null;
    });

  return _refreshInFlight;
}

// ---- Retry with exponential backoff for transient server errors ----
const MAX_RETRIES = 3;
const RETRY_STATUS_CODES = new Set([502, 503, 504]);

/** A failed request with no response. On a hosted origin this is not a local API. */
export function unreachableApiMessage(hostname?: string): string {
  const host = hostname ?? (typeof window !== 'undefined' ? window.location.hostname : '');
  const local = host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '';
  return local
    ? 'Unable to reach the local Concord API. If you are on this machine, the backend may be down — this is not your internet.'
    : 'Concord did not respond. This is not a local API. Check your connection and try again.';
}

const COUNCIL_REJECT_REASON: Record<string, string> = {
  knowledge_insufficient_structure: 'This public note needs more structure, such as a claim or a definition, before it can be shared.',
  media_missing_asset_or_title: 'This public media item needs a title or the file it points at.',
  formula_missing_composition: 'This public formula needs its composition before it can be shared.',
  dataset_insufficient_structure: 'This public dataset needs more structure before it can be shared.',
  software_insufficient_structure: 'This public software note needs more structure before it can be shared.',
  world_asset_missing_identity: 'This public world asset needs a name or an id before it can be shared.',
  low_value: 'This public save does not have enough content to share yet.',
};

/** Plain words for a council refusal. The score line is included only when the server sent both numbers. */
export function councilRejectSentence(
  reason: string | undefined,
  score?: number,
  minScore?: number,
): string | null {
  if (!reason) return null;
  const known = COUNCIL_REJECT_REASON[reason];
  const bar = typeof score === 'number' && typeof minScore === 'number'
    ? ` It scored ${score} and this save needs ${minScore}.`
    : '';
  if (known) return known + bar;
  if (reason === 'Council rejected DTU') return null;
  return reason.replace(/_/g, ' ') + bar;
}

/** Message for a rejected write. GETs stay quiet so a background poll does not toast. */
export function rejectedWriteMessage(
  status: number | undefined,
  data: { error?: string; message?: string; reason?: string; score?: number; minScore?: number } | undefined,
  method: string | undefined,
): string | null {
  if ((method || 'GET').toUpperCase() === 'GET') return null;
  if (status !== 400) return null;
  const msg = data?.message || data?.error;
  if (!msg) return 'That request was rejected.';
  const base = String(msg).replace(/_/g, ' ');
  if (base === 'Council rejected DTU') {
    const why = councilRejectSentence(data?.reason, data?.score, data?.minScore);
    if (why) return `${base}. ${why}`;
  }
  return base;
}
const RETRY_BASE_DELAY_MS = 1000;

// Lens-run refusals that are read-path noise, not a user action that just
// failed. unknown_macro stays HTTP 200 (never hits the 4xx toast). The rest
// are expected when a panel polls while logged out or the substrate is down.
const QUIET_LENS_ERRORS = new Set([
  'unknown_macro',
  'no_actor',
  'no_db',
  'not_found',
  'staking_unavailable',
  // Cross-lens recents and provenance panels poll read-only macros; a missing
  // lens id or db/table gap is not a user-visible failure.
  'missing_lens_id',
  'missing_dtu_id',
  'missing_field',
  'db_error',
  // Voice TTS is gated behind an explicit session opt-in. A 422 here just means
  // the user has not turned voice on; it is not an action failure to toast.
  'session voice opt-in required',
  // FIX-agents-015 leg 2: the fork panel (ForkPreviewPanel) renders the
  // friendly inline copy for dtu_not_found itself ('One or more of those DTU
  // ids do not exist — check the ids and try again.'). The global toast
  // would only duplicate the raw code ('dtu not found') on top of it.
  'dtu_not_found',
  // The GitHub trending feed is a read-only discovery card; when GitHub is in
  // backoff the card itself says so, so a global toast only repeats it.
  'github unavailable',
]);

/** True when the server is shedding/warming (not a permission gate). */
function isServiceWarmingOrOverloaded(error: AxiosError): boolean {
  return isServiceOverloadedPayload(error.response?.data);
}

/** Restart is ~10–20s. Not the load-shed / warming 503. */
export function isShuttingDownPayload(data: unknown): boolean {
  if (!data || typeof data !== 'object') return false;
  const body = data as { reason?: string; code?: string };
  return body.reason === 'shutting_down' || body.code === 'shutting_down';
}

function isShuttingDownResponse(error: AxiosError): boolean {
  return error.response?.status === 503 && isShuttingDownPayload(error.response?.data);
}

/** True when the body is the geocoder's opt-in outage shape (atlas). */
export function isGeocoderUnavailablePayload(data: unknown): boolean {
  if (!data || typeof data !== 'object') return false;
  const body = data as { code?: string; error?: string };
  return body.code === 'geocoder_unavailable' || body.error === 'geocoder_unavailable';
}

function isGeocoderUnavailableResponse(error: AxiosError): boolean {
  return error.response?.status === 503 && isGeocoderUnavailablePayload(error.response?.data);
}

/** Idempotent reads only. A write during restart must fail honestly. */
function isIdempotentRead(method: string | undefined): boolean {
  const m = (method || '').toLowerCase();
  return m === 'get' || m === 'head';
}

const SHUTDOWN_RETRY_CAP_MS = 20_000;

function shuttingDownRetryDelayMs(error: AxiosError): number {
  const data = error.response?.data as { retryAfterS?: number; retryAfter?: number } | undefined;
  const headerRetryAfter = error.response?.headers?.['retry-after'];
  const retryAfterS =
    (typeof data?.retryAfterS === 'number' && data.retryAfterS > 0 ? data.retryAfterS : undefined) ??
    (typeof data?.retryAfter === 'number' && data.retryAfter > 0 ? data.retryAfter : undefined) ??
    (headerRetryAfter ? Number(headerRetryAfter) : undefined);
  const hinted = Number.isFinite(retryAfterS) && (retryAfterS as number) > 0
    ? (retryAfterS as number) * 1000
    : 5_000;
  return Math.min(Math.max(hinted, 500), SHUTDOWN_RETRY_CAP_MS);
}

function retryDelayMsFor(error: AxiosError, retryCount: number): number {
  const data = error.response?.data as { retryAfterS?: number; retryAfter?: number } | undefined;
  const headerRetryAfter = error.response?.headers?.['retry-after'];
  const retryAfterS =
    (typeof data?.retryAfterS === 'number' && data.retryAfterS > 0 ? data.retryAfterS : undefined) ??
    (typeof data?.retryAfter === 'number' && data.retryAfter > 0 ? data.retryAfter : undefined) ??
    (headerRetryAfter ? Number(headerRetryAfter) : undefined);
  if (Number.isFinite(retryAfterS) && (retryAfterS as number) > 0) {
    // One short automatic retry for warmup/overload — prefer server hint.
    return Math.min(Math.max((retryAfterS as number) * 1000, 500), 10_000);
  }
  return RETRY_BASE_DELAY_MS * Math.pow(2, retryCount); // 1s, 2s, 4s
}

type RequestErrorEntry = Parameters<ReturnType<typeof useUIStore.getState>['addRequestError']>[0];

/**
 * Held restart-window errors are recorded only if the backend is still failing
 * when the window closes. The probe uses plain axios, not `api`, so a failing
 * probe does not re-enter this interceptor.
 */
const restartWindow: RestartWindow<RequestErrorEntry> = createRestartWindow<RequestErrorEntry>({
  isHealthy: () =>
    axios.get(`${api.defaults.baseURL ?? ''}/api/status`, { timeout: 5_000, withCredentials: true })
      .then((res) => Boolean(res.data?.ok)),
  record: (entry) => useUIStore.getState().addRequestError(entry),
});

api.interceptors.response.use(undefined, async (error: AxiosError) => {
  const config = error.config as InternalAxiosRequestConfig & { _retryCount?: number; _retried?: boolean };
  if (!config) return Promise.reject(error);
  // Background work backs off on its own schedule; retrying here would only
  // add load while the server is already shedding.
  if (isBackgroundRequest(config)) return Promise.reject(error);

  const status = error.response?.status;
  const warmingOrOverloaded = isServiceWarmingOrOverloaded(error);
  const shuttingDown = isShuttingDownResponse(error);
  // A geocoder_unavailable 503 is never auto-retried: its retryAfterS is a
  // hint for the user (the Atlas panels render "try again in N s"), and the
  // geocoder's door is rate-limited to 1 req/s — retrying would only queue
  // more lookups behind an outage.
  if (isGeocoderUnavailableResponse(error)) {
    return Promise.reject(error);
  }
  // A restart 503 is not a transient overload. Retry idempotent GETs with
  // a bounded backoff (the server is back in ~10–20s). Writes reject here
  // so a later retry cannot look like the write succeeded.
  if (shuttingDown && !isIdempotentRead(config.method)) {
    return Promise.reject(error);
  }
  // 503 family always retryable; also retry a single time on 429 when the body
  // is the load-shed/warmup path (never treat that as a permission gate).
  const isRetryable = shuttingDown
    ? isIdempotentRead(config.method)
    : ((status && RETRY_STATUS_CODES.has(status)) ||
      (warmingOrOverloaded && (status === 429 || status === 503)));
  const retryCount = config._retryCount || 0;
  const maxRetries = shuttingDown
    ? MAX_RETRIES
    : warmingOrOverloaded ? Math.max(1, Math.min(MAX_RETRIES, 2)) : MAX_RETRIES;

  if (isRetryable && retryCount < maxRetries) {
    config._retryCount = retryCount + 1;
    config._retried = true; // Signal to downstream interceptors that this request was already retried
    if (warmingOrOverloaded && !shuttingDown) {
      const shedBody = error.response?.data as { retryAfterS?: number; retryAfter?: number; warming?: boolean } | undefined;
      noteServerBusy({
        retryAfterS: shedBody?.retryAfterS ?? shedBody?.retryAfter,
        message: shedBody?.warming === true ? 'Concord warming up. Retrying…' : 'Server busy. Retrying…',
      });
    }
    const delay = shuttingDown ? shuttingDownRetryDelayMs(error) : retryDelayMsFor(error, retryCount);
    console.warn(`[API] Retrying ${config.method?.toUpperCase()} ${config.url} (attempt ${config._retryCount}/${maxRetries}) after ${delay}ms${warmingOrOverloaded ? ' [warming/overload]' : ''}`);
    await new Promise(resolve => setTimeout(resolve, delay));
    return api.request(config);
  }

  return Promise.reject(error);
});

// Helper to get CSRF token from cookie
function getCsrfToken(): string | null {
  if (typeof document === 'undefined') return null;
  const match = document.cookie.match(/csrf_token=([^;]+)/);
  return match ? match[1] : null;
}

// ---- Idempotency Key Generation (Category 2: Concurrency) ----
function generateIdempotencyKey(): string {
  const timestamp = Date.now().toString(36);
  const random = Math.random().toString(36).slice(2, 10);
  return `idem_${timestamp}_${random}`;
}

// Request interceptor for CSRF protection + idempotency
// SECURITY: API keys and session IDs are now handled via httpOnly cookies only
// This prevents XSS attacks from stealing credentials
api.interceptors.request.use(
  (config: InternalAxiosRequestConfig) => {
    // Global read-poll backoff — see _noteRateLimited's doc comment above.
    // Only ever skips GETs (background polls); mutations always go through
    // so a real user action still gets an honest, visible result.
    const isGet = (config.method || 'get').toLowerCase() === 'get';
    if (isBackgroundRequest(config)) config.headers['X-Concord-Background'] = '1';
    if (isGet && Date.now() < _globalReadBackoffUntil) {
      // Single-arg form only: CanceledError's runtime constructor takes
      // (message, config, request), but its .d.ts inherits AxiosError's
      // (message, code, config, ...) typing, so passing config positionally
      // here would type-check against `code: string` and fail tsc. Not
      // attaching config costs nothing — axios.isCancel() below only needs
      // the instance type, not its config.
      return Promise.reject(new axios.CanceledError('Too many requests at once. Try again in a moment.'));
    }
    // GB-1536 client backstop: a guest's non-GET is NEVER sent. The
    // request is refused here with a typed GuestActionBlocked and the
    // signup modal opens with the return-to — no silent failure, no
    // fake success, no navigation. Sole exception: a /api/lens/run call
    // whose (domain, action) is on the guest-read mirror list goes
    // through, and the server's spec registry gives the real verdict.
    if (isGet && isGuestMode() && isAccountOnlyRead(config.url)) {
      return Promise.reject(new GuestActionBlocked(currentReturnTo()));
    }
    if (typeof window !== 'undefined' && isGuestMode() && !isGet) {
      const url = typeof config.url === 'string' ? config.url : '';
      let allowed = false;
      if (url.includes('/api/lens/run')) {
        let body: unknown = config.data;
        if (typeof body === 'string') {
          try { body = JSON.parse(body); } catch { body = null; }
        }
        allowed = lensRunAllowedForGuest(body);
      }
      if (!allowed) {
        const returnTo = currentReturnTo();
        if (hasUserActivation()) openGuestAuth(returnTo);
        return Promise.reject(new GuestActionBlocked(returnTo));
      }
    }
    if (typeof window !== 'undefined') {
      // SECURITY: Add CSRF token for state-changing requests
      // Credentials are handled by httpOnly cookies (withCredentials: true)
      const stateChangingMethods = ['POST', 'PUT', 'DELETE', 'PATCH'];
      if (stateChangingMethods.includes(config.method?.toUpperCase() || '')) {
        const csrfToken = getCsrfToken();
        if (csrfToken) {
          config.headers['X-CSRF-Token'] = csrfToken;
        }
        // ---- Idempotency Key (Category 2: Concurrency) ----
        // Auto-generate for state-changing requests that don't already have one
        if (!config.headers['Idempotency-Key']) {
          config.headers['Idempotency-Key'] = generateIdempotencyKey();
        }
      }
    }
    // Handler refusals on /api/lens/run are HTTP 4xx with {ok:false, error}.
    // Resolve them so existing callers can read data.ok instead of throwing
    // before the check. 5xx still rejects (and stays in the retry set).
    // axios merges its defaults into the config before request interceptors run,
    // so `validateStatus` is always set here: axios's own default (2xx only) is
    // what arrives unless the caller chose one. Testing `!config.validateStatus`
    // never fired, every refusal rejected, and the error path dropped the
    // server's message on the way (fromAxiosError keeps no body).
    if (
      typeof config.url === 'string' &&
      config.url.includes('/api/lens/run') &&
      (!config.validateStatus
        || config.validateStatus === axios.defaults.validateStatus
        || config.validateStatus === api.defaults.validateStatus)
    ) {
      config.validateStatus = (status) => status < 500;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// Response interceptor for error handling + clock sync + observability
api.interceptors.response.use(
  (response) => {
    // ---- Clock Normalization (Category 4: Offline Sync) ----
    const serverDate = response.headers['date'];
    if (serverDate) {
      updateClockOffset(serverDate);
    }

    // ---- Observability (Category 5) ----
    // Track if server replayed an idempotent response
    if (response.headers['x-idempotent-replayed'] === 'true') {
      console.debug('[API] Idempotent replay detected for:', response.config?.url);
    }

    if (response.config?.url?.includes('/api/status')) {
      const auth = (response.data as { infrastructure?: { auth?: { mode?: string; usesJwt?: boolean; usesApiKey?: boolean } } })?.infrastructure?.auth;
      if (auth) {
        useUIStore.getState().setAuthPosture({
          mode: (auth.mode as 'public' | 'apikey' | 'jwt' | 'hybrid') || 'unknown',
          usesJwt: Boolean(auth.usesJwt),
          usesApiKey: Boolean(auth.usesApiKey),
        });
      }
    }

    // A 2xx proves the session is live again, so lift any refresh suppression.
    clearAuthRefreshBackoff();
    // A shed request that just got through, or any admitted mutation, means
    // the host is serving again. Background GETs stay out of this so a poll
    // that was never shed doesn't wipe a busy banner mid-retry.
    const admittedMethod = (response.config?.method || 'get').toUpperCase();
    const wasRetried = Boolean((response.config as { _retried?: boolean } | undefined)?._retried);
    if (wasRetried || admittedMethod !== 'GET') clearServerBusy();

    // A lens action that refused (insufficient balance, validation, authz)
    // is a 4xx we deliberately resolved above. Surface it once. Quiet codes
    // are read-path noise (logged-out list, unknown macro still on HTTP 200).
    const lensUrl = response.config?.url || '';
    const lensData = response.data as { ok?: boolean; error?: string; field?: string | null; reason?: string } | undefined;
    if (
      typeof window !== 'undefined' &&
      response.status >= 400 &&
      lensUrl.includes('/api/lens/run') &&
      lensData?.ok === false &&
      typeof lensData.error === 'string' &&
      !QUIET_LENS_ERRORS.has(lensData.error) &&
      !response.config?.inlineError
    ) {
      const store = useUIStore.getState();
      // F16 (PR #1707): a server handler TypeError is rewritten by the
      // dispatch to error:"invalid_input" (reason type_error /
      // not_a_function / invalid_time). That is a server defect, NOT the
      // user's input — but this toast printed it verbatim as
      // "invalid input", and because companion calls (diagnostics,
      // status refreshes) ride along with saves and creates, the red
      // toast fired on SUCCESSFUL operations and trained users to
      // ignore the error channel. Handler defects are recorded in the
      // request-error list (System Status) where they can be inspected,
      // never toasted as user mistakes. Genuine refusals still toast,
      // now with the field/reason the server named.
      const handlerDefect = isHandlerDefectRefusal(lensData.error, lensData.reason);
      if (handlerDefect) {
        let action = 'lens action';
        try {
          const body = typeof response.config?.data === 'string' ? JSON.parse(response.config.data) : response.config?.data;
          if (body?.action) action = String(body.action);
        } catch { /* keep the generic label */ }
        store.addRequestError({
          path: lensUrl,
          method: (response.config?.method || 'post').toUpperCase(),
          status: response.status,
          message: `${action} failed inside the server (invalid_input/${lensData.reason})`,
          reason: 'handler_defect',
        });
      } else {
        const existingToastCount = store.toasts.filter((t) => t.type === 'error' || t.type === 'warning').length;
        if (existingToastCount < 2) {
          store.addToast({ type: 'error', message: refusalToastMessage(lensData.error, lensData.field, lensData.reason) });
        }
      }
    }

    return response;
  },
  async (error: AxiosError) => {
    // A request we deliberately skipped in the interceptor above (read
    // backoff, active rate limit) — it never reached the network, so it
    // must never be logged as a real failure or surfaced as a toast.
    if (axios.isCancel(error)) {
      return Promise.reject(error);
    }
    // CB-1594: a guest write refused by the backstop never reached the
    // network — it is not a "Concord did not respond" failure.
    if (isGuestActionBlocked(error)) {
      return Promise.reject(error);
    }
    if (error.response) {
      const status = error.response.status;

      // SECURITY: Handle CSRF token expiration
      // Guard against infinite 403 retry loops with _csrfRetried flag
      // Also skip CSRF retry if the request was already retried by the transient-error interceptor
      if (status === 403) {
        const config = error.config as InternalAxiosRequestConfig & { _csrfRetried?: boolean; _retried?: boolean };
        const data = error.response.data as { code?: string };
        const isStateChanging = ['POST', 'PUT', 'DELETE', 'PATCH'].includes(config?.method?.toUpperCase() || '');

        if (data?.code === 'CSRF_FAILED' && isStateChanging && !config?._csrfRetried && !config?._retried) {
          // Refresh CSRF token and retry once
          try {
            await api.get('/api/auth/csrf-token');
            // Re-read the fresh CSRF token from cookie for the retried request
            const freshToken = getCsrfToken();
            if (freshToken && config) {
              config.headers['X-CSRF-Token'] = freshToken;
              config._csrfRetried = true;
            }
            return api.request(config!);
          } catch {
            console.error('Failed to refresh CSRF token');
          }
        }
      }

      if (status === 401 && typeof window !== 'undefined') {
        // Don't redirect on auth-check calls — let the component handle it
        const requestUrl = error.config?.url || '';
        if (
          requestUrl.includes('/api/auth/me') ||
          requestUrl.includes('/api/auth/csrf-token') ||
          requestUrl.includes('/api/auth/refresh')
        ) {
          return Promise.reject(error);
        }

        // GB-1536: a guest holds no session to refresh — a 401 is the
        // read-only boundary answering, not an expired login. A guest
        // ACTION that still reached the server (e.g. a fetch outside
        // this client) opens the signup modal with the return-to; a
        // guest read just rejects. Never a login-page bounce.
        if (isGuestMode()) {
          if (error.config?.method?.toUpperCase() !== 'GET' && hasUserActivation()) {
            openGuestAuth(currentReturnTo());
          }
          // Screens print this message; "status code 401" tells a visitor nothing.
          error.message = GUEST_BLOCKED_MESSAGE;
          return Promise.reject(error);
        }

        // ── Auto-refresh on access-token expiry ──────────────────────────
        // The 7-day access cookie expires while the 30-day refresh cookie
        // is still valid. Try a single refresh; on success, replay the
        // original request once. The `_authRetried` guard prevents an
        // infinite loop if the refresh itself returns 401.
        const config = error.config as InternalAxiosRequestConfig & { _authRetried?: boolean };
        if (config && !config._authRetried) {
          config._authRetried = true;
          try {
            await attemptTokenRefresh();
            // New cookies are now set; replay the original request. The
            // axios instance will pick up the refreshed CSRF + auth
            // cookies automatically via withCredentials.
            return api.request(config);
          } catch (refreshErr) {
            // Refresh failed — fall through to the redirect path.
            console.warn('[API] auth refresh failed, redirecting to login', refreshErr);
          }
        }

        // Don't redirect on background GET fetches — a stale query or
        // transient 401 shouldn't force navigation away from the page.
        // Only redirect on user-initiated mutations or explicit nav.
        const isBackgroundFetch = error.config?.method?.toUpperCase() === 'GET';
        if (isBackgroundFetch) {
          // If the refresh was already attempted and failed, the session is
          // truly dead. Toast once per ~30s so the user knows without spam.
          if ((error.config as InternalAxiosRequestConfig & { _authRetried?: boolean })?._authRetried && !isPublicPagePath(window.location.pathname)) {
            const now = Date.now();
            if (now > _sessionExpiredToastShownUntil) {
              _sessionExpiredToastShownUntil = now + SESSION_EXPIRED_TOAST_DEBOUNCE_MS;
              useUIStore.getState().addToast({
                type: 'warning',
                message: 'Session expired — please sign in again.',
                duration: 8000,
              });
            }
          }
          return Promise.reject(error);
        }
        // Don't redirect on public pages that don't require auth.
        if (!isPublicPagePath(window.location.pathname)) {
          // Clear entered flag to prevent redirect loop on next visit.
          // GB-1536: carry where the user was — /login?from=<here> —
          // instead of the old bare /login that stranded them at '/'.
          try { localStorage.removeItem('concord_entered'); } catch {}
          const from = encodeURIComponent(window.location.pathname + window.location.search);
          window.location.href = `/login?from=${from}`;
        }
      }
      // ---- Version Conflict Detection (Category 2: Concurrency) ----
      if (status === 409) {
        const data = error.response.data as { code?: string; currentVersion?: number };
        if (data?.code === 'VERSION_CONFLICT') {
          console.warn('[API] Version conflict detected. Current server version:', data.currentVersion);
        }
      }
      if (status === 429) {
        console.warn('Rate limited. Please slow down requests.');
        _noteRateLimited(error);
      }
      if (status >= 500) {
        console.error('Server error:', error.response.data);
      }
    } else if (error.request) {
      console.error('Network error - no response received');
    }

    if (typeof window !== 'undefined') {
      const data = error.response?.data as { ok?: boolean; error?: string; reason?: string; code?: string; warming?: boolean; permission?: string } | undefined;
      const requestId = (error.response?.headers?.['x-request-id'] as string | undefined) ||
        (error.response?.headers?.['X-Request-ID'] as string | undefined);
      const reason = data?.reason || data?.error || (error.response?.status === 401 ? 'Login required' : error.message);

      // Filter out expected errors that are not system failures:
      // - 404 on resource lookups (DTU, entity, inspect) = expected for missing resources
      // - 401/403 on a READ (GET) = an expected app STATE, not a failure: the
      //   user isn't logged in yet / not onboarded / not eligible. These are
      //   handled by the login + onboarding surfaces, and many are background
      //   polls (guidance/first-win @15s, presence, notifications) that would
      //   otherwise spam the "Issues" counter on every tick while a visitor
      //   walks around. Mutations (POST/PUT/PATCH/DELETE) and all 5xx are STILL
      //   surfaced — a write that's denied, or a real server error, is genuine.
      const requestPath = error.config?.url || '';
      const requestStatus = error.response?.status;
      const requestMethod = (error.config?.method || 'get').toUpperCase();
      const isExpected404 = requestStatus === 404 && /\/(dtus|entity|inspect|dtu_view)\//.test(requestPath);
      const isExpectedAuthRead = (requestStatus === 401 || requestStatus === 403) && requestMethod === 'GET';
      const isExpectedError = isExpected404 || isExpectedAuthRead;

      // NU-F3: an answered lens business refusal is not a request error.
      // /api/lens/run answers a refused macro at 4xx with { ok:false,
      // error } — e.g. Neuro Epoch on a recording with no event markers:
      // "Recording has no event markers to epoch around." The server
      // answered correctly, so recording it inflates the "Issues"
      // counter (OperatorErrorBanner counts requestErrorTotal raw) for
      // a non-error. Handler defects are the exception: a server
      // handler TypeError rewritten as invalid_input (reason type_error /
      // not_a_function / invalid_time) is a genuine server defect and
      // stays recorded, stamped reason 'handler_defect' so System
      // Status keeps counting it. 408 timeouts and 429 rate limits are
      // not business refusals and still record; 5xx and network
      // failures never reach this branch as 4xx and are untouched.
      const isLensRun = requestPath.includes('/api/lens/run');
      const isLens4xx =
        isLensRun &&
        requestStatus != null &&
        requestStatus >= 400 &&
        requestStatus < 500 &&
        requestStatus !== 408 &&
        requestStatus !== 429;
      const isLensHandlerDefect = isLens4xx && isHandlerDefectRefusal(data?.error, data?.reason);
      const isLensBusinessRefusal = isLens4xx && data?.ok === false && !isLensHandlerDefect;

      // Restart windows: a shutting-down 503 is not an issue (and opens the
      // window); 502/503/504 or a no-response network failure inside the window
      // is held until the backend is known to be back or still down at the end.
      if (isShuttingDownResponse(error)) {
        restartWindow.open();
      } else if (!isExpectedError && !isLensBusinessRefusal) {
        const entry = {
          path: error.config?.url,
          method: error.config?.method?.toUpperCase(),
          status: error.response?.status,
          code: data?.code,
          requestId,
          message: data?.error || error.message,
          reason: isLensHandlerDefect ? 'handler_defect' : reason,
        };
        if (!axios.isCancel(error) && isRestartFailure(error.response?.status, Boolean(error.response))) {
          restartWindow.hold(entry);
        } else {
          useUIStore.getState().addRequestError(entry);
        }
      }

      // Surface API errors as toasts — but throttle to avoid flooding the UI.
      // Only show toasts for user-facing errors, not background fetch failures.
      const store = useUIStore.getState();
      const toastStatus = error.response?.status;
      const isBackgroundFetch = error.config?.method?.toUpperCase() === 'GET';
      const existingToastCount = store.toasts.filter(t => t.type === 'error' || t.type === 'warning').length;
      // A background request's caller shows its own status (e.g. the studio's save badge).
      const shouldThrottle = existingToastCount >= 2 || isBackgroundRequest(error.config);

      if (!shouldThrottle) {
        const warmingOrOverloaded = isServiceOverloadedPayload(data);
        const shuttingDown = toastStatus === 503 && isShuttingDownPayload(data);
        if (shuttingDown && !isBackgroundFetch) {
          // The write was not applied. Do not describe it as a generic 500
          // and do not say we are retrying it.
          store.addToast({ type: 'error', message: 'Server restarting, try again.' });
        } else if (warmingOrOverloaded && (toastStatus === 503 || toastStatus === 429 || (toastStatus != null && toastStatus >= 500))) {
          // Shed / warmup is "server busy", not a dropped connection and not
          // a permission gate. The client already retries with Retry-After.
          const retryAfterRaw = (data as { retryAfterS?: number; retryAfter?: number } | undefined)?.retryAfterS
            ?? (data as { retryAfter?: number } | undefined)?.retryAfter;
          noteServerBusy({
            retryAfterS: typeof retryAfterRaw === 'number' ? retryAfterRaw : undefined,
            message: data?.warming === true ? 'Concord warming up. Retrying…' : 'Server busy. Retrying…',
          });
          store.addToast({
            type: 'warning',
            message: data?.warming === true ? 'Concord warming up — retry' : 'Server busy. Retrying shortly.',
          });
        } else if (toastStatus === 401) {
          store.addToast({ type: 'warning', message: 'Session expired. Please log in again.' });
        } else if (toastStatus === 403) {
          const code = data?.code;
          if (code === 'CSRF_FAILED') {
            store.addToast({ type: 'warning', message: 'Session security token expired. Refresh the page and try again.' });
          } else if (code === 'not_owner') {
            store.addToast({ type: 'error', message: 'That belongs to another account.' });
          } else if (code === 'PERMISSION_DENIED' && data?.permission) {
            store.addToast({ type: 'error', message: `Permission denied: ${data.permission}` });
          } else if (!isBackgroundFetch) {
            // A user action hit a bare 403 (no stamped code). Two unlike
            // causes share this shape — a stale session/CSRF state AND
            // real authorization denials from server paths that don't
            // stamp codes (role gates, sovereign gates, route-level
            // 403s) — so the copy names the block and at most both
            // causes. It must not claim session expiry or prescribe a
            // refresh: for a true denial, refreshing can never succeed
            // (Q83 interim copy; the durable fix is the server stamping
            // a code on every 403, a separate sweep).
            store.addToast({ type: 'warning', message: 'That action was blocked. It may be a permission restriction, or your session may have expired.' });
          }
          // Background GET 403 (e.g. role-gated telemetry polls hitting a
          // non-admin session): stay silent — the caller handles it.
        } else if (toastStatus === 429) {
          store.addToast({ type: 'warning', message: 'Too many requests. Please wait a moment.' });
        } else if (toastStatus && toastStatus >= 500 && !isBackgroundFetch && !isGeocoderUnavailableResponse(error)) {
          store.addToast({ type: 'error', message: 'Something went wrong on our end. Please try again.' });
        } else if (toastStatus === 400 && !isBackgroundFetch) {
          const rejected = error.config?.inlineError ? null : rejectedWriteMessage(toastStatus, data, error.config?.method);
          if (rejected) store.addToast({ type: 'error', message: rejected });
        } else if (!error.response && !isBackgroundFetch) {
          store.addToast({ type: 'error', message: unreachableApiMessage() });
        } else if (data?.ok === false && data?.error && !isBackgroundFetch) {
          store.addToast({ type: 'error', message: data.error.replace(/_/g, ' ') });
        }
      }
    }
    // Keep the raw axios error for a geocoder outage: the Atlas panels and
    // lensRun read code / retryAfterS from error.response.data, which the
    // ConcordError conversion would drop.
    if (isGeocoderUnavailableResponse(error)) return Promise.reject(error);
    // A guest-backstop rejection never reached the network and is not an
    // axios error — keep the typed GuestActionBlocked so callers can
    // branch on it instead of reading it as a network failure (GB-1536 §2a).
    if (isGuestActionBlocked(error)) return Promise.reject(error);
    return Promise.reject(fromAxiosError(error));
  }
);

interface LensRunSpec {
  domain: string;
  action?: string;
  name?: string;
  input?: Record<string, unknown>;
  signal?: AbortSignal;
  /** The screen shows this call's refusal next to the control: no pop-up as well. */
  inlineError?: boolean;
  /** Nobody is waiting on this call (an autosave): see `concordBackground`. */
  background?: boolean;
  /**
   * Opt into the honest macro lifecycle (ConKay event spine). When set, the
   * server emits macro:started/completed to the caller's user:<id> room tagged
   * with this id, so a HUD can correlate the REAL call's begin/finish events.
   * Omitted by default → the platform's normal traffic emits nothing.
   */
  runId?: string;
  /**
   * Phase 6 advisory intent tag (CSL routing): one of
   * 'chat' | 'vision' | 'slash' | 'skill' | 'macro'. The frontend stamps WHAT
   * dispatched this lens action so cc-sonnet's csl-router.js can weight the
   * confirmation — the routing decision itself stays server-side. Sent only
   * when present; the platform's normal traffic sends nothing extra.
   */
  intentType?: string;
}

/**
 * Passthrough for the exact `missing_api_key` refusal. Other `{ ok:false }`
 * bodies stay `{ ok, result, error }` so a validation `reason` does not
 * start appearing on callers that never read one.
 */
function honestKeyFields(node: unknown): { reason?: string; envVar?: string; signupUrl?: string; code?: string; retryAfterS?: number } {
  if (!node || typeof node !== 'object') return {};
  const n = node as Record<string, unknown>;
  // A geocoder outage keeps its code + retry hint through the unwrap so
  // panels can render "Geocoder unavailable — try again in N s" instead of
  // a raw error token.
  if (n.code === 'geocoder_unavailable' || n.error === 'geocoder_unavailable') {
    const out: { code: string; retryAfterS?: number } = { code: 'geocoder_unavailable' };
    if (typeof n.retryAfterS === 'number') out.retryAfterS = n.retryAfterS;
    return out;
  }
  const reason = typeof n.reason === 'string' ? n.reason : undefined;
  const error = typeof n.error === 'string' ? n.error : undefined;
  if (reason !== 'missing_api_key' && error !== 'missing_api_key') return {};
  const out: { reason?: string; envVar?: string; signupUrl?: string } = {
    reason: 'missing_api_key',
  };
  if (typeof n.envVar === 'string') out.envVar = n.envVar;
  if (typeof n.signupUrl === 'string') out.signupUrl = n.signupUrl;
  return out;
}

/**
 * lensRun — calls POST /api/lens/run and unwraps the response envelope.
 *
 * The route (server.js) wraps once: { ok, result }. registerLensAction
 * handlers themselves return { ok, result }, so the body is double-wrapped:
 *   { ok:true, result:{ ok:true, result:{...payload...} } }
 * This helper unwraps every { ok, result } layer so callers reach the real
 * payload. It returns an axios-shaped { data } object so it is a drop-in
 * replacement for `api.post('/api/lens/run', { domain, action, input })` —
 * callers keep reading `r.data?.result?.<field>` and `r.data?.ok`/`r.data?.error`.
 *
 * Two call forms:
 *   lensRun('crypto', 'holdings-list', { ... })          // positional (new code)
 *   lensRun({ domain: 'crypto', action: 'holdings-list', input: { ... } })  // object (drop-in)
 *
 * The unwrapped payload (`r.data.result`) is untyped by default so existing
 * `r.data?.result?.<field>` reads compile unchanged. Pass an explicit type for
 * compile-time safety in new code: `lensRun<MyShape>('domain', 'action', {})`.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function lensRun<T = any>(
  domainOrSpec: string | LensRunSpec,
  action?: string,
  input: Record<string, unknown> = {},
  runId?: string,
): Promise<{ data: { ok: boolean; result: T | null; error: string | null; message?: string | null; setupNeeded?: boolean; reason?: string; score?: number; minScore?: number; envVar?: string; signupUrl?: string; code?: string; retryAfterS?: number; status?: number } }> {
  try {
    let domain: string;
    let act: string;
    let inp: Record<string, unknown>;
    let signal: AbortSignal | undefined;
    let rid: string | undefined = runId;
    let intent: string | undefined;
    let background = false;
    let inlineError = false;
    if (typeof domainOrSpec === 'string') {
      domain = domainOrSpec;
      act = action || '';
      inp = input;
    } else {
      domain = domainOrSpec.domain;
      act = domainOrSpec.action || domainOrSpec.name || '';
      inp = domainOrSpec.input || {};
      signal = domainOrSpec.signal;
      rid = rid || domainOrSpec.runId;
      intent = domainOrSpec.intentType;
      background = domainOrSpec.background === true;
      inlineError = domainOrSpec.inlineError === true;
    }
    // axios config: thread the abort signal and (when opted in) the ConKay
    // correlation id header so the server scopes its honest lifecycle emits.
    const config: { signal?: AbortSignal; headers?: Record<string, string>; concordBackground?: boolean; inlineError?: boolean } = {};
    if (signal) config.signal = signal;
    if (background) config.concordBackground = true;
    if (inlineError) config.inlineError = true;
    if (rid) config.headers = { 'x-conkay-run-id': rid };
    const body: Record<string, unknown> = { domain, action: act, input: inp };
    // Phase 6 advisory intent tag — sent only when the caller opted in, so the
    // platform's normal traffic (the other ~265 lenses) sends nothing extra.
    if (intent) body.intentType = intent;
    const res = await api.post(
      '/api/lens/run',
      body,
      Object.keys(config).length ? config : undefined,
    );
    let node: unknown = res?.data;
    let err: string | null = null;
    let errMsg: string | null = null;
    // Unwrap while the node is an { ok, result } envelope (tolerates single OR double wrap).
    while (
      node && typeof node === 'object'
      && 'ok' in (node as Record<string, unknown>)
      && 'result' in (node as Record<string, unknown>)
    ) {
      const n = node as { ok: boolean; result: unknown; error?: string; message?: unknown };
      if (n.ok === false) {
        err = n.error || err;
        // Keep the refusal's human words: an { ok:false, result, message }
        // envelope used to arrive at the caller as the bare code only.
        if (typeof n.message === 'string' && n.message) errMsg = n.message;
      }
      node = n.result;
    }
    // Terminal { ok:false, error } (handler error path — no result key).
    // missing_api_key also keeps envVar/signupUrl so the panel can render
    // the honest "needs a key" state instead of a stripped error string.
    if (node && typeof node === 'object' && (node as { ok?: boolean }).ok === false) {
      const n = node as { error?: string; reason?: string; message?: string; setupNeeded?: boolean; score?: number; minScore?: number };
      return {
        data: {
          ok: false,
          result: null,
          error: String(n.error || n.reason || err || 'lens error'),
          // The handler's human `message`, carried alongside the machine
          // `error` code (additive — `error` keeps the code for callers
          // that branch on it; `message` is the display text).
          message: typeof n.message === 'string' ? n.message : errMsg,
          // A source that isn't configured on this server: screens show `message`, not the setting name.
          setupNeeded: n.setupNeeded === true ? true : undefined,
          // FIX-wellness-004 (layer 1): a Council rejection's reason /
          // score / minScore reach the panel through lensRun, so the panel
          // can name the rejection (councilRejectSentence) instead of
          // masking it as 'No DTU id returned.'. Additive optional fields
          // only; honestKeyFields still wins for missing_api_key (it is
          // spread after, and returns {} for a Council rejection).
          reason: typeof n.reason === 'string' ? n.reason : undefined,
          score: typeof n.score === 'number' ? n.score : undefined,
          minScore: typeof n.minScore === 'number' ? n.minScore : undefined,
          ...honestKeyFields(node),
        },
      };
    }
    return { data: err ? { ok: false, result: node as T, error: err, message: errMsg } : { ok: true, result: node as T, error: null } };
  } catch (e) {
    // Nobody is signed in: say so in both fields, so a screen that shows its own
    // "did not work" when `message` is empty does not call this a failure.
    if (isGuestActionBlocked(e)) {
      return { data: { ok: false, result: null, error: e.message, message: e.message, code: 'guest' } };
    }
    const body = (e as { response?: { data?: unknown } })?.response?.data;
    const bodyErr = body && typeof body === 'object' ? (body as { error?: unknown }).error : undefined;
    const message = typeof bodyErr === 'string' && bodyErr
      ? bodyErr
      : e instanceof Error ? e.message : String(e);
    // A shaped lens failure (server/lib/lens-run-http.js) puts the
    // handler's refusal at the body's top level as
    // { ok:false, error:<code>, message:<human> } under a 4xx, so it
    // lands here, not in the unwrap above. `error` above keeps the
    // code; carry the human message too, or every consumer downstream
    // has only the code to show the user (the F15 "network error"
    // banner pattern in the repos workspace).
    const bodyMsg = body && typeof body === 'object' ? (body as { message?: unknown }).message : undefined;
    // HTTP status of a failed call (0 = no response), so a caller can tell
    // "server busy, try later" from a refusal without parsing the message.
    const statusCode = (e as { statusCode?: unknown })?.statusCode ?? (e as { response?: { status?: unknown } })?.response?.status;
    const status = typeof statusCode === 'number' ? { status: statusCode } : {};
    // FIX-wellness-004 (layer 1): same carry-through as the unwrap path
    // above — a shaped 4xx refusal (e.g. a Council rejection) keeps its
    // reason / score / minScore so the panel can name it.
    const bodyNode = body && typeof body === 'object' ? (body as { reason?: unknown; score?: unknown; minScore?: unknown }) : {};
    return { data: { ok: false, result: null, error: message, message: typeof bodyMsg === 'string' ? bodyMsg : null, reason: typeof bodyNode.reason === 'string' ? bodyNode.reason : undefined, score: typeof bodyNode.score === 'number' ? bodyNode.score : undefined, minScore: typeof bodyNode.minScore === 'number' ? bodyNode.minScore : undefined, ...honestKeyFields(body), ...status } };
  }
}

/**
 * True when a value represents a 403/forbidden — handles all three shapes the
 * admin lenses encounter:
 *   • a ConcordError from fromAxiosError() (useQuery/axios path): statusCode 403 / code FORBIDDEN
 *   • a raw axios error or fetch Response:                        response?.status / status === 403
 *   • a lensRun() envelope {ok:false, error}:                     the message string (statusCode is
 *     lost in the catch, so we match "forbidden" / "insufficient permission" / "403")
 * Used by admin-gated lens pages to render <AdminRequiredState/> instead of a blank page.
 */
export function isForbidden(x: unknown): boolean {
  if (!x || typeof x !== 'object') return false;
  const o = x as {
    statusCode?: unknown;
    status?: unknown;
    response?: { status?: unknown; data?: { code?: unknown; error?: unknown } };
    code?: unknown;
    ok?: unknown;
    error?: unknown;
    data?: { code?: unknown; error?: unknown };
  };
  // Ghost-blocker: CSRF / bot-gate / write-auth / anon-rate 403s are NOT admin ACL.
  // AdminRequiredState must not fire when the real issue is missing CSRF, empty UA,
  // session cookie drop, or rate-limit noise.
  const code = o.code ?? o.data?.code ?? o.response?.data?.code;
  const errStr = [o.error, o.data?.error, o.response?.data?.error]
    .filter((v) => typeof v === 'string')
    .join(' ');
  if (
    code === 'CSRF_FAILED' ||
    code === 'PROD_WRITE_AUTH' ||
    code === 'ANON_RATE_LIMIT' ||
    code === 'AUTH_REQUIRED' ||
    code === 'bot_access_denied' ||
    /csrf|bot_access_denied|rate limit|authentication required/i.test(errStr)
  ) {
    return false;
  }
  if (o.statusCode === 403 || o.status === 403 || o.response?.status === 403) return true;
  if (o.code === 'FORBIDDEN') return true;
  if (o.ok === false && typeof o.error === 'string'
      && /forbidden|insufficient permission|status code 403|(^|\D)403(\D|$)/i.test(o.error)) return true;
  return false;
}

// Typed API helper functions matching actual backend endpoints
export const apiHelpers = {
  // System status
  status: {
    get: () => api.get('/api/status'),
  },

  // Jobs management
  jobs: {
    status: () => api.get('/api/jobs/status'),
    toggle: (job: string, enabled: boolean) =>
      api.post('/api/jobs/toggle', { job, enabled }),
  },

  // DTU operations (note: endpoint is /api/dtus - plural)
  dtus: {
    list: (params?: { scope?: string; limit?: number; offset?: number }) => api.get('/api/dtus', { params }),
    paginated: (params: {
      limit?: number;
      offset?: number;
      query?: string;
      tags?: string;
      tier?: string;
      scope?: string;
      page?: number;
      pageSize?: number;
    }) => api.get('/api/dtus/paginated', { params }),
    syncToLens: (id: string, data: { lens: string; scope?: string }) =>
      api.post(`/api/dtus/${id}/sync-lens`, data),
    syncFromGlobal: (dtuId: string) =>
      api.post('/api/dtus/sync-from-global', { dtuId }),

    create: (data: CreateDTURequest) => api.post('/api/dtus', data),

    update: (id: string, patch: UpdateDTURequest) =>
      api.patch(`/api/dtus/${id}`, patch),

    get: (id: string) => api.get(`/api/dtus/${id}`),
    delete: (id: string) => api.delete(`/api/dtus/${id}`),
    search: (query: string) => api.get('/api/dtus/search', { params: { q: query } }),
    lineage: (id: string) => api.get(`/api/dtus/${id}/lineage`),
    stats: () => api.get('/api/dtus/stats'),
    children: (id: string) => api.get(`/api/dtus/${id}/children`),
    myDtus: (params?: { limit?: number; offset?: number }) =>
      api.get('/api/dtus/mine', { params }),

    // .dtu file format export/import
    exportDtu: (id: string) =>
      api.get(`/api/dtus/${id}/export.dtu`, { responseType: 'blob' }),
    importDtu: (data: ArrayBuffer) =>
      api.post('/api/dtus/import', data, { headers: { 'Content-Type': 'application/octet-stream' } }),
  },

  // Ingest operations
  ingest: {
    manual: (data: {
      text: string;
      title?: string;
      tags?: string[];
      makeGlobal?: boolean;
      declaredSourceType?: string;
    }) => api.post('/api/ingest', data),

    queue: (data: {
      text: string;
      title?: string;
      tags?: string[];
      makeGlobal?: boolean;
      declaredSourceType?: string;
    }) => api.post('/api/ingest/queue', data),
  },

  // Autocrawl operations
  autocrawl: {
    manual: (data: {
      url: string;
      makeGlobal?: boolean;
      declaredSourceType?: string;
      tags?: string[];
    }) => api.post('/api/autocrawl', data),

    queue: (data: {
      url: string;
      makeGlobal?: boolean;
      declaredSourceType?: string;
      tags?: string[];
    }) => api.post('/api/autocrawl/queue', data),
  },

  // Chat operations
  chat: {
    send: (message: string, mode: ChatRequest['mode'] = 'overview') =>
      api.post('/api/chat?full=1', { message, mode } satisfies ChatRequest),

    ask: (message: string, mode: ChatRequest['mode'] = 'overview') =>
      api.post('/api/ask?full=1', { message, mode } satisfies ChatRequest),

    feedback: (data: { sessionId: string; rating: 'up' | 'down' | number; messageIndex?: number; comment?: string }) =>
      api.post('/api/chat/feedback', data),

    webMetrics: () => api.get('/api/chat/web-metrics'),
  },

  // Cognitive status (combined)
  cognitive: {
    status: () => api.get('/api/cognitive/status'),
  },

  // LOAF system status (aggregated)
  loaf: {
    status: () => api.get('/api/loaf/status'),
  },

  // Dream mode (synthesis + capture pipeline)
  dream: {
    run: (data?: { seed?: string }) => api.post('/api/dream', data || {}),
    capture: (text: string, tags?: string[], title?: string) =>
      api.post('/api/dream/capture', { text, tags, title }),
    history: (limit = 50) => api.get(`/api/dream/history?limit=${limit}`),
    convergences: () => api.get('/api/dream/convergences'),
  },

  // Reseed DTUs
  reseed: {
    run: (force: boolean = false) => api.post('/api/reseed', { force }),
  },

  // Forge (DTU creation modes)
  forge: {
    manual: (data: ForgeManualRequest) =>
      api.post('/api/forge/manual', data),
    hybrid: (data: ForgeHybridRequest) =>
      api.post('/api/forge/hybrid', data),
    auto: (data: ForgeAutoRequest) =>
      api.post('/api/forge/auto', data),
    fromSource: (data: ForgeFromSourceRequest) =>
      api.post('/api/forge/fromSource', data),
  },

  // Simulations (worldmodel)
  simulations: {
    list: () => api.get('/api/worldmodel/simulations'),
    get: (simId: string) => api.get(`/api/worldmodel/simulations/${simId}`),
    run: (data: { prompt?: string }) => api.post('/api/worldmodel/simulate', data),
  },

  // Personas
  personas: {
    list: () => api.get('/api/personas'),

    speak: (personaId: string, text: string) =>
      api.post(`/api/personas/${personaId}/speak`, { text } satisfies PersonaSpeakRequest),

    animate: (personaId: string, kind: PersonaAnimateRequest['kind'] = 'talk') =>
      api.post(`/api/personas/${personaId}/animate`, { kind } satisfies PersonaAnimateRequest),
  },

  // Council (review + proposal voting)
  council: {
    reviewGlobal: () => api.post('/api/council/review-global', {}),
    weekly: () => api.post('/api/council/weekly', {}),
    vote: (data: VoteRequest & { proposalId?: string }) =>
      api.post('/api/council/vote', data),
    tally: (dtuId: string) => api.get(`/api/council/tally/${dtuId}`),
    credibility: (data: CredibilityRequest) =>
      api.post('/api/council/credibility', data),
    proposePromotion: (dtuId: string, reason?: string) =>
      api.post('/api/council/propose-promotion', { dtuId, reason }),
    proposals: (status?: string) =>
      api.get('/api/council/proposals', { params: status ? { status } : {} }),
  },

  // Swarm
  swarm: {
    run: (prompt: string, count: number = 6) =>
      api.post('/api/swarm', { prompt, count }),
  },

  // Credits (wallet system)
  credits: {
    getWallet: (walletId: string) =>
      api.post('/api/credits/wallet', { walletId }),

    earn: (walletId: string, amount: number, reason: string = 'quest') =>
      api.post('/api/credits/earn', { walletId, amount, reason }),

    spend: (walletId: string, amount: number, reason: string = 'spend') =>
      api.post('/api/credits/spend', { walletId, amount, reason }),
  },

  // Note: Marketplace is defined in v4.0 APIs section below

  // Global feed
  universe: {
    stats: () => api.get('/api/universe/stats'),
    dtus: (params?: { domain?: string; limit?: number }) => api.get('/api/universe/dtus', { params }),
    initialize: (data: { mode: string; domains?: string[] }) => api.post('/api/universe/initialize', data),
    preferences: (prefs: Record<string, unknown>) => api.put('/api/universe/preferences', prefs),
  },

  globalTimeline: {
    browse: (params?: { domain?: string; search?: string; page?: number }) => api.get('/api/global/browse', { params }),
    submit: (data: { dtuId: string; reason?: string }) => api.post('/api/global/submit', data),
    sync: (data: { dtuIds: string[] }) => api.post('/api/global/sync', data),
    review: (data: { submissionId: string; action: string; reason?: string }) => api.post('/api/global/review', data),
    queue: () => api.get('/api/global/queue'),
    contributions: () => api.get('/api/global/contributions'),
  },

  global: {
    feed: () => api.get('/api/global/feed'),
    // "Everything Real" paginated endpoints
    dtusPaginated: (params?: { q?: string; limit?: number; offset?: number; visibility?: string; tier?: string }) =>
      api.get('/api/dtus/paginated', { params }),
    artifactsPaginated: (params?: { q?: string; limit?: number; offset?: number; type?: string; visibility?: string }) =>
      api.get('/api/artifacts/paginated', { params }),
    jobsPaginated: (params?: { q?: string; limit?: number; offset?: number; type?: string; status?: string }) =>
      api.get('/api/jobs/paginated', { params }),
    marketplacePaginated: (params?: { q?: string; limit?: number; offset?: number; visibility?: string }) =>
      api.get('/api/marketplace/paginated', { params }),
  },

  // Durable artifacts (Everything Real)
  durableArtifacts: {
    upload: (data: { type?: string; title?: string; data: string; mime_type?: string; filename?: string; visibility?: string; owner_user_id?: string }) =>
      api.post('/api/artifacts/upload', data),
    download: (id: string, userId?: string) =>
      api.get(`/api/artifacts/${id}/download`, { params: { user_id: userId }, responseType: 'blob' }),
    info: (id: string) => api.get(`/api/artifacts/${id}/info`),
  },

  // Durable marketplace (Everything Real)
  durableMarketplace: {
    createListing: (data: { owner_user_id: string; title: string; description?: string; price_cents?: number; currency?: string; license_id?: string }) =>
      api.post('/api/marketplace/listings', data),
    attachAsset: (listingId: string, artifactId: string) =>
      api.post(`/api/marketplace/listings/${listingId}/assets`, { artifact_id: artifactId }),
    publish: (listingId: string) => api.post(`/api/marketplace/listings/${listingId}/publish`),
    getListing: (id: string) => api.get(`/api/marketplace/listings/${id}`),
    purchase: (listingId: string, userId: string) =>
      api.post(`/api/marketplace/listings/${listingId}/purchase`, { user_id: userId }),
  },

  // Durable studio (Everything Real)
  durableStudio: {
    createProject: (data: { name?: string; bpm?: number; key?: string; scale?: string; genre?: string; owner_user_id?: string }) =>
      api.post('/api/studio/projects', data),
    listProjects: (params?: { owner_user_id?: string; limit?: number; offset?: number }) =>
      api.get('/api/studio/projects', { params }),
    getProject: (id: string) => api.get(`/api/studio/projects/${id}`),
    updateProject: (id: string, data: Record<string, unknown>) => api.patch(`/api/studio/projects/${id}`, data),
    addTrack: (projectId: string, data: { name?: string; type?: string; instrument_id?: string }) =>
      api.post(`/api/studio/projects/${projectId}/tracks`, data),
    addClip: (projectId: string, trackId: string, data: Record<string, unknown>) =>
      api.post(`/api/studio/projects/${projectId}/tracks/${trackId}/clips`, data),
    addEffects: (projectId: string, trackId: string, chain: unknown[]) =>
      api.post(`/api/studio/projects/${projectId}/tracks/${trackId}/effects`, { chain }),
    render: (projectId: string, data?: { format?: string; settings?: Record<string, unknown> }) =>
      api.post(`/api/studio/${projectId}/render`, data),
    vocalAnalyze: (data: { project_id: string; track_id: string; owner_user_id?: string }) =>
      api.post('/api/studio/vocal/analyze', data),
    vocalProcess: (data: { project_id: string; track_id: string; corrections?: string[]; owner_user_id?: string }) =>
      api.post('/api/studio/vocal/process', data),
    masterJob: (data: { project_id: string; preset?: string; target_lufs?: number; format?: string; owner_user_id?: string }) =>
      api.post('/api/studio/master/job', data),
  },

  // Durable distribution (Everything Real)
  durableDistribution: {
    createRelease: (data: { artifact_id: string; title?: string; artist_name?: string; license_terms?: string; visibility?: string; owner_user_id?: string }) =>
      api.post('/api/distribution/releases', data),
  },

  // Lens items sync
  lensItems: {
    sync: (data: { lens_id: string; artifact_id?: string; dtu_id?: string; owner_user_id?: string; metadata?: Record<string, unknown> }) =>
      api.post('/api/lens-items/sync', data),
    list: (lensId: string) => api.get(`/api/lens-items/${lensId}`),
  },

  // Events log
  eventsLog: {
    list: (params?: { type?: string; limit?: number; offset?: number }) =>
      api.get('/api/events/log', { params }),
  },

  // Schema version
  schemaVersion: {
    get: () => api.get('/api/schema/version'),
  },

  // ═══════════════════════════════════════════════════════════════
  // Guidance Layer v1
  // ═══════════════════════════════════════════════════════════════

  guidance: {
    // System health
    health: () => api.get('/api/system/health'),

    // Enhanced paginated events with scope/type filters
    eventsPaginated: (params?: { type?: string; scope?: string; entityType?: string; entityId?: string; limit?: number; offset?: number }) =>
      api.get('/api/events/paginated', { params }),

    // Object Inspector
    inspect: (entityType: string, entityId: string) =>
      api.get(`/api/inspect/${entityType}/${entityId}`),

    // Real DTU version history (full body_json per version, from dtu_versions)
    dtuVersions: (dtuId: string) =>
      api.get(`/api/dtus/${dtuId}/versions`),

    // Undo
    undo: (undoToken: string, userId?: string) =>
      api.post('/api/undo', { undoToken, user_id: userId }),

    // Action preview (dry-run)
    previewAction: (data: { action: string; entityType?: string; entityId?: string; params?: Record<string, unknown> }) =>
      api.post('/api/preview-action', data),

    // Context suggestions
    suggestions: (lens?: string, userId?: string) =>
      api.get('/api/guidance/suggestions', { params: { lens, user_id: userId } }),

    // First-win wizard status
    firstWin: () => api.get('/api/guidance/first-win'),

    // Guided DTU CRUD (with undo tokens)
    createDtu: (data: { title?: string; body?: Record<string, unknown>; tags?: string[]; visibility?: string; tier?: string; owner_user_id?: string }) =>
      api.post('/api/dtus/guided', data),
    updateDtu: (id: string, data: Record<string, unknown>) =>
      api.put(`/api/dtus/guided/${id}`, data),
    deleteDtu: (id: string) =>
      api.delete(`/api/dtus/guided/${id}`),

    // Guided lens sync (with undo)
    syncLensItem: (data: { lens_id: string; artifact_id?: string; dtu_id?: string; owner_user_id?: string; metadata?: Record<string, unknown> }) =>
      api.post('/api/lens-items/guided-sync', data),

    // Guided marketplace publish (with undo)
    publishListing: (listingId: string) =>
      api.post(`/api/marketplace/listings/${listingId}/guided-publish`),
  },

  // ═══════════════════════════════════════════════════════════════
  // Economy System
  // ═══════════════════════════════════════════════════════════════

  economy: {
    // Balance
    balance: (userId?: string) =>
      api.get('/api/economy/balance', { params: { user_id: userId } }),

    // Transaction history
    history: (params?: { user_id?: string; type?: string; limit?: number; offset?: number }) =>
      api.get('/api/economy/history', { params }),

    // Token purchase
    buy: (data: { user_id?: string; amount: number; source?: string }) =>
      api.post('/api/economy/buy', data),

    // Transfer
    transfer: (data: { from?: string; to: string; amount: number; metadata?: Record<string, unknown> }) =>
      api.post('/api/economy/transfer', data),

    // Marketplace purchase
    marketplacePurchase: (data: { buyer_id?: string; seller_id: string; amount: number; listing_id?: string }) =>
      api.post('/api/economy/marketplace-purchase', data),

    // Withdrawals
    withdraw: (data: { user_id?: string; amount: number }) =>
      api.post('/api/economy/withdraw', data),
    withdrawals: (params?: { user_id?: string; limit?: number; offset?: number }) =>
      api.get('/api/economy/withdrawals', { params }),
    cancelWithdrawal: (withdrawalId: string, userId?: string) =>
      api.post(`/api/economy/withdrawals/${withdrawalId}/cancel`, { user_id: userId }),

    // Info
    fees: () => api.get('/api/economy/fees'),
    platformBalance: () => api.get('/api/economy/platform-balance'),
    integrity: () => api.get('/api/economy/integrity'),

    // Admin
    adminTransactions: (params?: { type?: string; status?: string; limit?: number; offset?: number }) =>
      api.get('/api/economy/admin/transactions', { params }),
    adminWithdrawals: (params?: { status?: string; limit?: number; offset?: number }) =>
      api.get('/api/economy/admin/withdrawals', { params }),
    adminApproveWithdrawal: (withdrawalId: string, reviewerId?: string) =>
      api.post(`/api/economy/admin/withdrawals/${withdrawalId}/approve`, { reviewer_id: reviewerId }),
    adminRejectWithdrawal: (withdrawalId: string, reviewerId?: string) =>
      api.post(`/api/economy/admin/withdrawals/${withdrawalId}/reject`, { reviewer_id: reviewerId }),
    adminProcessWithdrawal: (withdrawalId: string) =>
      api.post(`/api/economy/admin/withdrawals/${withdrawalId}/process`),
    adminReverse: (transactionId: string, reason?: string) =>
      api.post('/api/economy/admin/reverse', { transaction_id: transactionId, reason }),

    // Stripe Checkout
    createCheckout: (tokens: number, userId?: string) =>
      api.post('/api/economy/buy/checkout', { tokens, user_id: userId }),

    // Economy config (Stripe enabled, fee schedule, limits)
    config: () => api.get('/api/economy/config'),

    // Stripe Connect
    connectStripe: (userId?: string) =>
      api.post('/api/stripe/connect/onboard', { user_id: userId }),
    connectStatus: (userId?: string) =>
      api.get('/api/stripe/connect/status', { params: { user_id: userId } }),

    // Merit Credit Score
    meritScore: (userId: string) =>
      api.get(`/api/economy/merit-score/${userId}`),

    // Royalty Cascade Visualization
    royaltyCascade: (dtuId: string) =>
      api.get(`/api/economy/royalty-cascade/${dtuId}`),
    creatorRoyalties: (creatorId: string, params?: { limit?: number; offset?: number }) =>
      api.get(`/api/economy/royalties/creator/${creatorId}`, { params }),

    // Admin Treasury Dashboard
    adminTreasury: () =>
      api.get('/api/admin/treasury'),

    // Invoice DTU creation
    createInvoice: (data: { lineItems: Array<{ description: string; quantity: number; unitPrice: number }>; taxRate?: number; dueDate?: string; payerName?: string; payeeName?: string; notes?: string; currency?: string }) =>
      api.post('/api/economy/invoice', data),

    // Tax summary DTU generation
    createTaxSummary: (data?: { year?: number }) =>
      api.post('/api/economy/tax-summary', data || {}),
  },

  // Macros
  macros: {
    run: (recipeName: string, ctx?: Record<string, unknown>) =>
      api.post('/api/macros/run', { recipeName, ctx }),
  },

  // Events
  events: {
    list: () => api.get('/api/events'),
  },

  // v4.0 APIs

  // Plugin Marketplace
  marketplace: {
    listings: () => api.get('/api/marketplace/listings'),
    browse: (params?: { search?: string; category?: string; page?: number }) =>
      api.get('/api/marketplace/browse', { params }),
    submit: (data: PluginSubmitRequest) =>
      api.post('/api/marketplace/submit', data),
    install: (data: PluginInstallRequest) =>
      api.post('/api/marketplace/install', data),
    installed: () => api.get('/api/marketplace/installed'),
    review: (data: PluginReviewRequest) =>
      api.post('/api/marketplace/review', data),
  },

  // Graph Queries
  graph: {
    query: (dsl: string) => api.post('/api/graph/query', { dsl } satisfies GraphQueryRequest),
    visual: (params?: GraphVisualParams & { includeShadow?: boolean }) =>
      api.get('/api/graph/visual', { params }),
    force: (params?: GraphForceParams) =>
      api.get('/api/graph/force', { params }),
    search: (q: string, limit = 8) => api.get('/api/graph/search', { params: { q, limit } }),
  },

  // Feature 44: Prediction Markets (wired to LOAF hypothesis market)
  predictions: {
    list: (params?: { state?: string; domain?: string }) =>
      api.get('/api/predictions', { params }),
    create: (data: { claim: string; evidence?: Array<{ text: string; confidence?: number }>; domain?: string }) =>
      api.post('/api/predictions', data),
    resolve: (id: string) =>
      api.post(`/api/predictions/${id}/resolve`, {}),
    leaderboard: (params?: { limit?: number }) =>
      api.get('/api/predictions/leaderboard', { params }),
  },

  // Feature 45: Plugin Manager
  plugins: {
    list: () => api.get('/api/plugins'),
    get: (pluginId: string) => api.get(`/api/plugins/${pluginId}`),
    metrics: () => api.get('/api/plugins/metrics'),
    remove: (pluginId: string) => api.delete(`/api/plugins/${pluginId}`),
  },

  // Feature 46: Macro Explorer
  adminMacros: {
    all: () => api.get('/api/admin/macros'),
    domains: () => api.get('/api/macros/domains'),
    byDomain: (domain: string) => api.get(`/api/macros/${domain}`),
  },

  // Schema System
  schema: {
    list: () => api.get('/api/schema'),
    create: (data: { name: string; kind: string; fields: unknown[] }) =>
      api.post('/api/schema', data),
    validate: (data: { schemaName: string; data: unknown }) =>
      api.post('/api/schema/validate', data),
    apply: (data: { schemaName: string; dtuId: string; data: unknown }) =>
      api.post('/api/schema/apply', data),
  },

  // Auto-Tagging
  autotag: {
    analyze: (data: { dtuId?: string; content?: string }) =>
      api.post('/api/autotag/analyze', data),
    apply: (data: { dtuId: string; tags?: string[]; domain?: string }) =>
      api.post('/api/autotag/apply', data),
    batch: (data: { tier?: string; limit?: number; dryRun?: boolean }) =>
      api.post('/api/autotag/batch', data),
  },

  // Visual
  visual: {
    moodboard: (params?: { tags?: string; tier?: string; maxNodes?: number }) =>
      api.get('/api/visual/moodboard', { params }),
    sunburst: (params?: { maxDepth?: number; maxNodes?: number }) =>
      api.get('/api/visual/sunburst', { params }),
    timeline: (params?: { startDate?: string; endDate?: string; limit?: number }) =>
      api.get('/api/visual/timeline', { params }),
  },

  // Whiteboard
  whiteboard: {
    list: () => api.get('/api/whiteboards'),
    get: (id: string) => api.get(`/api/whiteboard/${id}`),
    create: (data: { title: string; linkedDtus?: string[] }) =>
      api.post('/api/whiteboard', data),
    update: (id: string, data: { elements?: unknown[]; linkedDtus?: string[] }) =>
      api.put(`/api/whiteboard/${id}`, data),
  },

  // Automations
  automations: {
    list: () => api.get('/api/automations'),
    create: (data: CreateAutomationRequest) =>
      api.post('/api/automations', data),
    run: (id: string, triggerData?: unknown) =>
      api.post(`/api/automations/${id}/run`, triggerData || {}),
    delete: (id: string) => api.delete(`/api/automations/${id}`),
  },

  // Integrations
  integrations: {
    list: () => api.get('/api/integrations'),
    obsidianExport: (data: { dtuIds?: string[]; includeLineage?: boolean }) =>
      api.post('/api/obsidian/export', data),
    obsidianImport: (files: unknown[]) => api.post('/api/obsidian/import', { files }),
    notionImport: (pages: unknown[]) => api.post('/api/notion/import', { pages }),
  },

  // Database & Performance
  db: {
    status: () => api.get('/api/db/status'),
    migrate: () => api.post('/api/db/migrate', {}),
    sync: (batchSize?: number) => api.post('/api/db/sync', { batchSize }),
  },

  redis: {
    stats: () => api.get('/api/redis/stats'),
  },

  perf: {
    metrics: () => api.get('/api/perf/metrics'),
    gc: () => api.post('/api/perf/gc', {}),
  },

  backpressure: {
    status: () => api.get('/api/backpressure/status'),
  },

  // PWA & Mobile
  pwa: {
    manifest: () => api.get('/manifest.json'),
    swConfig: () => api.get('/api/pwa/sw-config'),
  },

  mobile: {
    shortcuts: () => api.get('/api/mobile/shortcuts'),
    dtu: (id: string) => api.get(`/api/mobile/dtu/${id}`),
  },

  // =============================================
  // NEW: Backend systems previously not connected
  // =============================================

  // Affect Translation Spine (ATS)
  affect: {
    state: (sessionId?: string) =>
      api.get('/api/affect/state', { params: { sessionId } }),
    emit: (sessionId: string, event: { type: string; intensity: number; polarity: number; payload?: unknown }) =>
      // The event route (and the ATS event schema) key the session from
      // body.source.sessionId — a top-level sessionId is never read there,
      // which silently landed every emit on the fallback session.
      api.post('/api/affect/event', { ...event, source: { sessionId } }),
    policy: (sessionId?: string) =>
      api.get('/api/affect/policy', { params: { sessionId } }),
    reset: (sessionId: string, mode?: string) =>
      api.post('/api/affect/reset', { sessionId, mode }),
    events: (sessionId: string) =>
      api.get('/api/affect/events', { params: { sessionId } }),
    health: () => api.get('/api/affect/health'),
  },

  // Agent self-directed goal governance (server.js "GOAL SYSTEM MACROS" —
  // distinct from the personal-OKR `goals` domain macros in domains/goals.js;
  // this is Concord's own propose->evaluate->founder-approve->activate loop
  // for its autonomous knowledge-work goals). Surfaced by AgentAutonomyPanel.
  goals: {
    list: (params?: { state?: string; type?: string; limit?: number }) => api.get('/api/goals', { params }),
    get: (goalId: string) => api.get(`/api/goals/${goalId}`),
    create: (data: { title: string; description?: string; type?: string; priority?: number; tags?: string[] }) =>
      api.post('/api/goals', data),
    evaluate: (goalId: string) => api.post(`/api/goals/${goalId}/evaluate`, {}),
    approve: (goalId: string) => api.post(`/api/goals/${goalId}/approve`, {}),
    progress: (goalId: string, data: { progress: number; note?: string }) =>
      api.post(`/api/goals/${goalId}/progress`, data),
    complete: (goalId: string) => api.post(`/api/goals/${goalId}/complete`, {}),
    activate: (goalId: string) => api.post(`/api/goals/${goalId}/activate`, {}),
    abandon: (goalId: string, reason?: string) => api.post(`/api/goals/${goalId}/abandon`, { reason }),
    remove: (goalId: string) => api.delete(`/api/goals/${goalId}`),
    status: () => api.get('/api/goals/status'),
    autoPropose: () => api.post('/api/goals/auto-propose', {}),
    config: (data?: Record<string, unknown>) => (data ? api.post('/api/goals/config', data) : api.get('/api/goals/config')),
  },

  // Metacognition
  metacognition: {
    status: () => api.get('/api/metacognition/status'),
    blindspots: () => api.get('/api/metacognition/blindspots'),
    calibration: () => api.get('/api/metacognition/calibration'),
    introspection: () => api.get('/api/metacognition/introspection-status'),
    predictions: () => api.get('/api/metacognition/predictions'),
    assessments: () => api.get('/api/metacognition/assessments'),
    domainRecord: () => api.get('/api/metacognition/domain-record'),
    // NOTE: the backend macro (recordPrediction, server.js) reads `input.statement`,
    // not `claim` — a prior version of this helper sent `claim` and every prediction
    // silently recorded an empty statement. Keep the caller-facing param named
    // `claim` (readable call sites) but map it onto the field the macro actually reads.
    predict: (data: { claim: string; confidence: number; domain?: string }) =>
      api.post('/api/metacognition/predict', { statement: data.claim, confidence: data.confidence, domain: data.domain }),
    // NOTE: resolvePrediction (server.js) reads `input.correct` (or legacy `wasCorrect`),
    // not `outcome` — a prior version sent `{outcome}` so every resolve silently recorded
    // as incorrect regardless of which button the user clicked.
    resolve: (predictionId: string, outcome: boolean) =>
      api.post(`/api/metacognition/predictions/${predictionId}/resolve`, { correct: outcome }),
    // NOTE: assessKnowledge (server.js) reads `input.topic`, not `domain` — a prior
    // version sent `{domain}` so every assessment silently failed with
    // "topic required" (only visible in the browser console, never surfaced to the
    // user), and the Knowledge Confidence Map / Skill Timeline could never populate.
    assess: (data: { domain: string }) =>
      api.post('/api/metacognition/assess', { topic: data.domain }),
    // NOTE: introspectOnFailures (server.js) scopes the run by `focus`
    // (predictions whose statement or domain mentions a focus term) and
    // names the scope in its result — the S-MC-3 build made the focus
    // real server-side; it was previously accepted and ignored.
    introspect: (data: { focus?: string }) =>
      api.post('/api/metacognition/introspect', data),
    // NOTE: selectStrategy (server.js) reads `input.problem`, not `strategy` — not
    // currently called anywhere in the frontend, but fixed for correctness since a
    // future caller sending `{strategy}` would silently get `problem description
    // required` back.
    strategy: (data: { strategy: string; params?: Record<string, unknown> }) =>
      api.post('/api/metacognition/strategy', { problem: data.strategy, ...data.params }),
  },

  // Meta-learning
  // NOTE: `define_strategy` (backend macro behind POST .../strategies) reads
  // `input.domain` — there is no `type` concept on the backend model. A
  // strategy's identity is its subject `domain` (used to group/rank via
  // `best_strategy(domain)`); its tunable knobs are the `parameters` block
  // the server derives (learningRate/explorationRate/batchSize/etc), not a
  // client-chosen "type" label.
  metalearning: {
    status: () => api.get('/api/metalearning/status'),
    strategies: () => api.get('/api/metalearning/strategies'),
    bestStrategy: (domain?: string) =>
      api.get('/api/metalearning/strategies/best', { params: domain ? { domain } : undefined }),
    createStrategy: (data: { name: string; domain?: string; params?: Record<string, unknown> }) =>
      api.post('/api/metalearning/strategies', data),
    adaptStrategy: (strategyId: string) =>
      api.post(`/api/metalearning/strategies/${strategyId}/adapt`, {}),
    recordOutcome: (strategyId: string, data: { success: boolean; performance?: number }) =>
      api.post(`/api/metalearning/strategies/${strategyId}/outcome`, data),
    curriculum: (data: { topic: string }) =>
      api.post('/api/metalearning/curriculum', data),
    adaptations: () => api.get('/api/metalearning/adaptations'),
    curricula: () => api.get('/api/metalearning/curricula'),
    deleteStrategy: (strategyId: string) =>
      api.delete(`/api/metalearning/strategies/${strategyId}`),
    updateStrategy: (strategyId: string, data: { name?: string; domain?: string }) =>
      api.patch(`/api/metalearning/strategies/${strategyId}`, data),
    deleteCurriculum: (curriculumId: string) =>
      api.delete(`/api/metalearning/curricula/${curriculumId}`),
    updateCurriculum: (curriculumId: string, data: { topic: string }) =>
      api.patch(`/api/metalearning/curricula/${curriculumId}`, data),
  },

  // Reasoning chains — field names match the real backend contract
  // (server.js createReasoningChain / addReasoningStep / concludeChain).
  // NOTE: this previously sent {premise,content} and an empty conclude body,
  // which the backend engine doesn't read (it reads question/goal/type on
  // create, and HARD-REJECTS addStep with no `justification`) — every
  // add-step call failed and conclude wrote the literal string
  // "[object Object]" as the chain's conclusion. Fixed 2026-07 (Wave 3
  // reasoning-lens audit); see docs/lens-specs/reasoning-capability-map.md.
  reasoning: {
    create: (data: { question: string; goal?: string; type?: string }) =>
      api.post('/api/reasoning/chains', data),
    addStep: (chainId: string, data: { conclusion: string; justification: string; premises?: string[]; rule?: string; type?: string }) =>
      api.post(`/api/reasoning/chains/${chainId}/steps`, data),
    conclude: (chainId: string, data: { statement: string }) =>
      api.post(`/api/reasoning/chains/${chainId}/conclude`, data),
    validate: (stepId: string) =>
      api.post(`/api/reasoning/steps/${stepId}/validate`, {}),
    list: () => api.get('/api/reasoning/chains'),
    remove: (chainId: string) => api.delete(`/api/reasoning/chains/${chainId}`),
    trace: (chainId: string) => api.get(`/api/reasoning/chains/${chainId}/trace`),
    status: () => api.get('/api/reasoning/status'),
  },

  // Hypothesis testing
  hypothesis: {
    list: () => api.get('/api/hypothesis'),
    get: (hypothesisId: string) => api.get(`/api/hypothesis/${hypothesisId}`),
    create: (data: { statement: string; domain?: string; evidence?: string[] }) =>
      api.post('/api/hypothesis', data),
    evaluate: (hypothesisId: string) =>
      api.post(`/api/hypothesis/${hypothesisId}/evaluate`, {}),
    addEvidence: (hypothesisId: string, data: { evidence: string; supports: boolean }) =>
      api.post(`/api/hypothesis/${hypothesisId}/evidence`, data),
    experiment: (hypothesisId: string, data: { design?: string }) =>
      api.post(`/api/hypothesis/${hypothesisId}/experiment`, data),
    status: () => api.get('/api/hypothesis/status'),
  },

  // Inference engine. Field names below match the real macro handlers
  // exactly (server.js `addInferenceFact`/`queryWithInference`/
  // `syllogisticReason` — search those names) — they read flat
  // subject/predicate/object (facts+query) or majorPremise/minorPremise
  // (syllogism) directly off the POST body. Earlier shapes here
  // ({facts:[...]}, {query:"..."}, {major,minor}) didn't match any of
  // those, so every call silently no-opped against blank/wildcard
  // fields — see docs/lens-specs/inference-capability-map.md.
  inference: {
    status: () => api.get('/api/inference/status'),
    facts: (data: { subject: string; predicate: string; object: string; confidence?: number; negated?: boolean; universal?: boolean }) =>
      api.post('/api/inference/facts', data),
    rules: (data: { name?: string; type?: string; antecedent: { subject?: string; predicate: string; object?: string }; consequent: { subject?: string; predicate: string; object?: string }; confidence?: number }) =>
      api.post('/api/inference/rules', data),
    query: (data: { subject?: string; predicate?: string; object?: string }) =>
      api.post('/api/inference/query', data),
    syllogism: (data: { majorPremise: string; minorPremise: string }) =>
      api.post('/api/inference/syllogism', data),
    forwardChain: (data: { maxIterations?: number }) =>
      api.post('/api/inference/forward-chain', data),
  },

  // Agent system
  agents: {
    list: () => api.get('/api/agents'),
    get: (id: string) => api.get(`/api/agents/${id}`),
    status: () => api.get('/api/agents/status'),
    spawnResearch: (topic: string) => api.post('/api/agents/spawn-research', { topic }),
    create: (data: { name: string; type?: string; config?: Record<string, unknown> }) =>
      api.post('/api/agents', data),
    enable: (id: string) => api.post(`/api/agents/${id}/enable`, {}),
    tick: (id: string) => api.post(`/api/agents/${id}/tick`, {}),
  },

  // Transfer learning
  transfer: {
    history: () => api.get('/api/transfer/history'),
    analogies: (data: { source: string; target?: string }) =>
      api.post('/api/transfer/analogies', data),
    apply: (data: { patternId: string; targetDomain: string }) =>
      api.post('/api/transfer/apply', data),
    classifyDomain: (data: { content: string }) =>
      api.post('/api/transfer/classify-domain', data),
    extractPattern: (data: { dtuId: string }) =>
      api.post('/api/transfer/extract-pattern', data),
  },

  // Spaced repetition (SRS)
  srs: {
    due: () => api.get('/api/srs/due'),
    scheduled: () => api.get('/api/srs/scheduled'),
    add: (dtuId: string) => api.post(`/api/srs/${dtuId}/add`, {}),
    review: (dtuId: string, data: { quality: number }) =>
      api.post(`/api/srs/${dtuId}/review`, data),
    remove: (dtuId: string) => api.delete(`/api/srs/${dtuId}`),
  },

  // Commonsense knowledge
  commonsense: {
    facts: () => api.get('/api/commonsense/facts'),
    addFact: (data: { subject: string; relation: string; object: string }) =>
      api.post('/api/commonsense/facts', data),
    query: (data: { query: string }) =>
      api.post('/api/commonsense/query', data),
    surface: (dtuId: string) =>
      api.post(`/api/commonsense/surface/${dtuId}`, {}),
    assumptions: (dtuId: string) =>
      api.get(`/api/commonsense/assumptions/${dtuId}`),
    status: () => api.get('/api/commonsense/status'),
  },

  // Explanation generation
  explanation: {
    recent: () => api.get('/api/explanation/recent'),
    status: () => api.get('/api/explanation/status'),
    generate: (data: { topic: string; depth?: string }) =>
      api.post('/api/explanation', data),
    forDtu: (dtuId: string) =>
      api.post(`/api/explanation/dtu/${dtuId}`, {}),
  },

  // Voice & multimodal
  voice: {
    transcribe: (data: FormData) =>
      api.post('/api/voice/transcribe', data, { headers: { 'Content-Type': 'multipart/form-data' } }),
    ingest: (data: FormData) =>
      api.post('/api/voice/ingest', data, { headers: { 'Content-Type': 'multipart/form-data' } }),
    tts: (data: { text: string; voice?: string }) =>
      api.post('/api/voice/tts', data, { responseType: 'blob' }),
  },

  // Daily notes & reminders
  daily: {
    get: () => api.get('/api/daily'),
    list: () => api.get('/api/daily/list'),
    digest: () => api.post('/api/digest', {}),
    getDigest: () => api.get('/api/digest'),
    createReminder: (data: { title: string; dueAt: string; dtuId?: string }) =>
      api.post('/api/reminders', data),
    dueReminders: () => api.get('/api/reminders/due'),
    completeReminder: (id: string) =>
      api.post(`/api/reminders/${id}/complete`, {}),
  },

  // Temporal reasoning
  temporal: {
    validate: (data: { claims: unknown[] }) =>
      api.post('/api/temporal/validate', data),
    recency: (data: { dtuIds: string[] }) =>
      api.post('/api/temporal/recency', data),
    frame: (data: { name: string; start: string; end: string }) =>
      api.post('/api/temporal/frame', data),
    frames: () => api.get('/api/temporal/frames'),
    sim: (data: { scenario: string; timespan?: string }) =>
      api.post('/api/temporal/sim', data),
  },

  // Grounding — embodied reality-anchoring substrate (distinct from the
  // `lens.runDomain('grounding', ...)` fact-checking macros below; see
  // docs/lens-specs/grounding-capability-map.md for the two-systems split).
  grounding: {
    sensors: () => api.get('/api/grounding/sensors'),
    registerSensor: (data: { name: string; type?: string; unit?: string; endpoint?: string; pollInterval?: number }) =>
      api.post('/api/grounding/sensors', data),
    readings: () => api.get('/api/grounding/readings'),
    addReading: (data: { sensorId: string; value: number; unit: string }) =>
      api.post('/api/grounding/readings', data),
    context: () => api.get('/api/grounding/context'),
    status: () => api.get('/api/grounding/status'),
    ground: (dtuId: string, data?: { location?: string; context?: string; confidence?: number }) =>
      api.post(`/api/grounding/ground/${dtuId}`, data || {}),
    linkCalendar: (dtuId: string, data: { title?: string; startTime?: string; endTime?: string; location?: string }) =>
      api.post(`/api/grounding/calendar/${dtuId}`, data),
    proposeAction: (data: { type?: string; description: string; payload?: Record<string, unknown>; goalId?: string }) =>
      api.post('/api/grounding/actions', data),
    approveAction: (actionId: string) =>
      api.post(`/api/grounding/actions/${actionId}/approve`, {}),
    removeSensor: (sensorId: string) =>
      api.post(`/api/grounding/sensors/${sensorId}/remove`, {}),
    removeReading: (readingId: string) =>
      api.post(`/api/grounding/readings/${readingId}/remove`, {}),
    withdrawAction: (actionId: string) =>
      api.post(`/api/grounding/actions/${actionId}/withdraw`, {}),
    actions: { pending: () => api.get('/api/grounding/actions/pending') },
  },

  // World model (expanded - existing simulations covers basic)
  worldmodel: {
    status: () => api.get('/api/worldmodel/status'),
    entities: () => api.get('/api/worldmodel/entities'),
    createEntity: (data: { name: string; type: string; properties?: Record<string, unknown> }) =>
      api.post('/api/worldmodel/entities', data),
    getEntity: (entityId: string) => api.get(`/api/worldmodel/entities/${entityId}`),
    updateEntity: (entityId: string, data: Record<string, unknown>) =>
      api.put(`/api/worldmodel/entities/${entityId}`, data),
    relations: () => api.get('/api/worldmodel/relations'),
    createRelation: (data: { from: string; to: string; type: string }) =>
      api.post('/api/worldmodel/relations', data),
    counterfactual: (data: { scenario: string; changes: Record<string, unknown> }) =>
      api.post('/api/worldmodel/counterfactual', data),
  },

  // Sovereignty (expanded + scope isolation + consent management)
  sovereignty: {
    status: () => api.get('/api/sovereignty/status'),
    audit: () => api.post('/api/sovereignty/audit', {}),
    setup: (mode: string, selectedDomains?: string[]) =>
      api.post('/api/sovereignty/setup', { mode, selectedDomains }),
    preferences: (globalAssistConsent: string) =>
      api.put('/api/sovereignty/preferences', { globalAssistConsent }),
    unsync: (domain?: string) =>
      api.post('/api/sovereignty/unsync', { domain: domain || null }),
    resolve: (data: {
      sessionId: string;
      choice: string;
      globalDTUIds: string[];
      originalPrompt: string;
      lens?: string;
      remember?: boolean;
    }) => api.post('/api/chat/sovereignty-resolve', data),
  },

  // Experience Learning
  experience: {
    status: () => api.get('/api/experience/status'),
    retrieve: (data: { domain?: string; topic?: string; keywords?: string[] }) =>
      api.post('/api/experience/retrieve', data),
    patterns: () => api.get('/api/experience/patterns'),
    consolidate: () => api.post('/api/experience/consolidate', {}),
    strategies: () => api.get('/api/experience/strategies'),
    recent: (limit?: number) => api.get('/api/experience/recent', { params: { limit } }),
  },

  // Attention Management
  attention: {
    status: () => api.get('/api/attention/status'),
    createThread: (data: { type?: string; priority?: number; description?: string; domain?: string }) =>
      api.post('/api/attention/thread', data),
    completeThread: (data: { threadId: string; output?: unknown }) =>
      api.post('/api/attention/thread/complete', data),
    threads: () => api.get('/api/attention/threads'),
    queue: () => api.get('/api/attention/queue'),
    addBackground: (data: { type?: string; handler?: string; priority?: number }) =>
      api.post('/api/attention/background', data),
  },

  // Reflection Engine
  reflection: {
    status: () => api.get('/api/reflection/status'),
    recent: (limit?: number) => api.get('/api/reflection/recent', { params: { limit } }),
    selfModel: () => api.get('/api/reflection/self-model'),
    insights: () => api.get('/api/reflection/insights'),
    reflect: (data: { prompt: string; response: string; mode?: string; domain?: string }) =>
      api.post('/api/reflection/reflect', data),
  },

  // Auth - uses httpOnly cookies (token also returned for non-browser clients)
  auth: {
    login: (data: LoginRequest) =>
      api.post('/api/auth/login', data),

    register: (data: RegisterRequest) =>
      api.post('/api/auth/register', data),

    logout: () => api.post('/api/auth/logout', {}),

    me: () => api.get('/api/auth/me'),

    // Get CSRF token (called automatically on page load)
    csrfToken: () => api.get('/api/auth/csrf-token'),

    // API key management (for programmatic access)
    apiKeys: {
      list: () => api.get('/api/auth/api-keys'),
      create: (data: CreateApiKeyRequest) =>
        api.post('/api/auth/api-keys', data),
      delete: (id: string) => api.delete(`/api/auth/api-keys/${id}`),
      rotate: (id: string) => api.post(`/api/auth/api-keys/${id}/rotate`, {}),
    },

    // Audit log (admin only)
    auditLog: (params?: { limit?: number; offset?: number; category?: string; action?: string }) =>
      api.get('/api/auth/audit-log', { params }),
  },

  // =============================================
  // ARTISTRY GLOBAL: Music Production & Art Platform
  // =============================================

  artistry: {
    // Assets (Phase 1)
    assets: {
      list: (params?: { type?: string; genre?: string; search?: string; ownerId?: string; sort?: string; limit?: number; offset?: number }) =>
        api.get('/api/artistry/assets', { params }),
      get: (id: string) => api.get(`/api/artistry/assets/${id}`),
      create: (data: { type: string; title?: string; description?: string; tags?: string[]; genre?: string; bpm?: number; key?: string; ownerId?: string; metadata?: Record<string, unknown> }) =>
        api.post('/api/artistry/assets', data),
      update: (id: string, data: Record<string, unknown>) =>
        api.patch(`/api/artistry/assets/${id}`, data),
      delete: (id: string) => api.delete(`/api/artistry/assets/${id}`),
    },

    blobs: {
      upload: (data: { data: string; mimeType?: string; filename?: string }) =>
        api.post('/api/artistry/blobs', data),
      get: (id: string) => api.get(`/api/artistry/blobs/${id}`),
    },

    genres: () => api.get('/api/artistry/genres'),
    assetTypes: () => api.get('/api/artistry/asset-types'),
    stats: () => api.get('/api/artistry/stats'),

    // Studio / DAW (Phase 2-6)
    studio: {
      projects: {
        list: (params?: { ownerId?: string }) =>
          api.get('/api/artistry/studio/projects', { params }),
        get: (id: string) => api.get(`/api/artistry/studio/projects/${id}`),
        create: (data: { title?: string; bpm?: number; key?: string; scale?: string; genre?: string; ownerId?: string }) =>
          api.post('/api/artistry/studio/projects', data),
        update: (id: string, data: Record<string, unknown>) =>
          api.patch(`/api/artistry/studio/projects/${id}`, data),
      },
      tracks: {
        add: (projectId: string, data: { name?: string; type?: string; instrumentId?: string; color?: string }) =>
          api.post(`/api/artistry/studio/projects/${projectId}/tracks`, data),
        update: (projectId: string, trackId: string, data: Record<string, unknown>) =>
          api.patch(`/api/artistry/studio/projects/${projectId}/tracks/${trackId}`, data),
        delete: (projectId: string, trackId: string) =>
          api.delete(`/api/artistry/studio/projects/${projectId}/tracks/${trackId}`),
        addEffect: (projectId: string, trackId: string, data: { effectId: string; params?: Record<string, unknown> }) =>
          api.post(`/api/artistry/studio/projects/${projectId}/tracks/${trackId}/effects`, data),
        addClip: (projectId: string, trackId: string, data: { name?: string; startBar?: number; lengthBars?: number; assetId?: string; midiNotes?: unknown[] }) =>
          api.post(`/api/artistry/studio/projects/${projectId}/tracks/${trackId}/clips`, data),
      },
      instruments: () => api.get('/api/artistry/studio/instruments'),
      effects: () => api.get('/api/artistry/studio/effects'),
      vocal: {
        analyze: (data: { projectId: string; trackId: string }) =>
          api.post('/api/artistry/studio/vocal/analyze', data),
        process: (data: { projectId: string; trackId: string; corrections?: string[] }) =>
          api.post('/api/artistry/studio/vocal/process', data),
      },
      master: (data: { projectId: string; preset?: string; targetLufs?: number; format?: string }) =>
        api.post('/api/artistry/studio/master', data),
    },

    // Distribution (Phase 7)
    distribution: {
      releases: {
        list: (params?: { ownerId?: string; genre?: string; search?: string; sort?: string }) =>
          api.get('/api/artistry/distribution/releases', { params }),
        get: (id: string) => api.get(`/api/artistry/distribution/releases/${id}`),
        create: (data: { title?: string; artistName?: string; trackIds?: string[]; genre?: string; ownerId?: string }) =>
          api.post('/api/artistry/distribution/releases', data),
      },
      stream: (data: { assetId: string; userId?: string; duration?: number }) =>
        api.post('/api/artistry/distribution/stream', data),
      streams: (assetId: string) => api.get(`/api/artistry/distribution/streams/${assetId}`),
      follow: (data: { followerId: string; followedId: string }) =>
        api.post('/api/artistry/distribution/follow', data),
      unfollow: (data: { followerId: string; followedId: string }) =>
        api.post('/api/artistry/distribution/unfollow', data),
      followers: (userId: string) => api.get(`/api/artistry/distribution/followers/${userId}`),
      following: (userId: string) => api.get(`/api/artistry/distribution/following/${userId}`),
      feed: (userId: string) => api.get(`/api/artistry/distribution/feed/${userId}`),
      embeds: {
        create: (data: { assetId?: string; releaseId?: string; style?: string }) =>
          api.post('/api/artistry/distribution/embeds', data),
        get: (id: string) => api.get(`/api/artistry/distribution/embeds/${id}`),
      },
    },

    // Marketplace (Phase 8)
    marketplace: {
      beats: {
        list: (params?: { genre?: string; bpmMin?: number; bpmMax?: number; key?: string; search?: string; sort?: string }) =>
          api.get('/api/artistry/marketplace/beats', { params }),
        create: (data: { title?: string; assetId?: string; bpm?: number; key?: string; genre?: string; tags?: string[]; licenses?: string[]; ownerId?: string }) =>
          api.post('/api/artistry/marketplace/beats', data),
      },
      stems: {
        list: () => api.get('/api/artistry/marketplace/stems'),
        create: (data: { title?: string; assetIds?: string[]; genre?: string; price?: number; ownerId?: string }) =>
          api.post('/api/artistry/marketplace/stems', data),
      },
      samples: {
        list: () => api.get('/api/artistry/marketplace/samples'),
        create: (data: { title?: string; assetIds?: string[]; sampleCount?: number; genre?: string; price?: number; ownerId?: string }) =>
          api.post('/api/artistry/marketplace/samples', data),
      },
      art: {
        list: () => api.get('/api/artistry/marketplace/art'),
        create: (data: { title?: string; assetId?: string; artType?: string; style?: string; price?: number; ownerId?: string }) =>
          api.post('/api/artistry/marketplace/art', data),
      },
      splits: {
        create: (data: { assetId?: string; releaseId?: string; participants: { userId: string; name?: string; role?: string; percentage: number }[] }) =>
          api.post('/api/artistry/marketplace/splits', data),
        get: (id: string) => api.get(`/api/artistry/marketplace/splits/${id}`),
      },
      licenses: () => api.get('/api/artistry/marketplace/licenses'),
      // The buyer is the signed-in account; the server ignores and the actor
      // guard refuses a body buyerId naming anyone else.
      purchase: (data: { listingId: string; listingType?: string; licenseType?: string }) =>
        api.post('/api/artistry/marketplace/purchase', data),
      // Buyer's own purchase history — real read of the purchase state
      // machine (server/economy/purchases.js), auth-scoped to the caller.
      purchases: (params?: { status?: string; limit?: number; offset?: number }) =>
        api.get('/api/artistry/marketplace/purchases', { params }),
    },

    // Collaboration (Phase 9)
    collab: {
      sessions: {
        list: (params?: { userId?: string }) =>
          api.get('/api/artistry/collab/sessions', { params }),
        create: (data: { projectId: string; hostId?: string; maxParticipants?: number; mode?: string }) =>
          api.post('/api/artistry/collab/sessions', data),
        join: (sessionId: string, data: { userId?: string } = {}) =>
          api.post(`/api/artistry/collab/sessions/${sessionId}/join`, data),
        leave: (sessionId: string, data: { userId?: string } = {}) =>
          api.post(`/api/artistry/collab/sessions/${sessionId}/leave`, data),
        action: (sessionId: string, data: { userId: string; action: string; data?: unknown }) =>
          api.post(`/api/artistry/collab/sessions/${sessionId}/action`, data),
        chat: (sessionId: string, data: { userId: string; message: string }) =>
          api.post(`/api/artistry/collab/sessions/${sessionId}/chat`, data),
      },
      remix: {
        list: (params?: { originalAssetId?: string; remixerId?: string }) =>
          api.get('/api/artistry/collab/remixes', { params }),
        create: (data: { originalAssetId?: string; remixerId?: string; title?: string; genre?: string }) =>
          api.post('/api/artistry/collab/remix', data),
      },
      share: {
        list: (params?: { userId?: string }) =>
          api.get('/api/artistry/collab/shared', { params }),
        create: (data: { projectId: string; ownerId?: string; sharedWithIds?: string[]; permissions?: Record<string, boolean> }) =>
          api.post('/api/artistry/collab/share', data),
      },
    },

    // AI Production Assistant (Phase 10)
    ai: {
      analyzeProject: (data: { projectId: string }) =>
        api.post('/api/artistry/ai/analyze-project', data),
      suggestChords: (data: { key?: string; scale?: string; genre?: string; currentChords?: string[] }) =>
        api.post('/api/artistry/ai/suggest-chords', data),
      suggestMelody: (data: { key?: string; scale?: string; bpm?: number; bars?: number; style?: string }) =>
        api.post('/api/artistry/ai/suggest-melody', data),
      suggestDrums: (data: { bpm?: number; genre?: string; bars?: number; swing?: number }) =>
        api.post('/api/artistry/ai/suggest-drums', data),
      genreCoach: (data: { userId?: string; genre: string }) =>
        api.post('/api/artistry/ai/genre-coach', data),
      learning: {
        start: (data: { userId?: string; topic?: string; level?: string }) =>
          api.post('/api/artistry/ai/learning/start', data),
        completeLesson: (data: { pathId: string; moduleId: string; lesson: string }) =>
          api.post('/api/artistry/ai/learning/complete-lesson', data),
        get: (pathId: string) => api.get(`/api/artistry/ai/learning/${pathId}`),
      },
      session: (data: { userId?: string; projectId?: string; question?: string }) =>
        api.post('/api/artistry/ai/session', data),
    },
  },

  // ---- Film Studio API ----
  filmStudio: {
    constants: () => api.get('/api/film-studio/constants'),
    create: (data: Record<string, unknown>) => api.post('/api/film-studio/films', data),
    get: (id: string) => api.get(`/api/film-studio/films/${id}`),
    update: (id: string, data: Record<string, unknown>) => api.put(`/api/film-studio/films/${id}`, data),
    preview: (id: string) => api.get(`/api/film-studio/films/${id}/preview`),
    previewAnalytics: (id: string) => api.get(`/api/film-studio/films/${id}/preview/analytics`),
    components: (id: string) => api.get(`/api/film-studio/films/${id}/components`),
    createComponent: (id: string, data: Record<string, unknown>) => api.post(`/api/film-studio/films/${id}/components`, data),
    crew: (id: string) => api.get(`/api/film-studio/films/${id}/crew`),
    addCrew: (id: string, data: Record<string, unknown>) => api.post(`/api/film-studio/films/${id}/crew`, data),
    discover: (params?: Record<string, unknown>) => api.get('/api/film-studio/discover', { params }),
    remixes: (id: string) => api.get(`/api/film-studio/films/${id}/remixes`),
    createRemix: (id: string, data: Record<string, unknown>) => api.post(`/api/film-studio/films/${id}/remixes`, data),
    series: (id: string) => api.get(`/api/film-studio/films/${id}/series`),
    createSeries: (data: Record<string, unknown>) => api.post('/api/film-studio/series', data),
    watchParty: {
      create: (data: Record<string, unknown>) => api.post('/api/film-studio/watch-parties', data),
      join: (id: string) => api.post(`/api/film-studio/watch-parties/${id}/join`),
    },
    analytics: (id: string) => api.get(`/api/film-studio/films/${id}/analytics`),
    gift: (data: Record<string, unknown>) => api.post('/api/film-studio/gift', data),
  },

  // ---- Media Upload API ----
  media: {
    upload: (data: Record<string, unknown>) => api.post('/api/media/upload', data),
    uploadUrl: (data: Record<string, unknown>) => api.post('/api/media/upload/url', data),
    get: (id: string) => api.get(`/api/media/${id}`),
    stream: (id: string) => api.get(`/api/media/${id}/stream`),
    thumbnail: (id: string) => api.get(`/api/media/${id}/thumbnail`),
    transcode: (id: string, data: Record<string, unknown>) => api.post(`/api/media/${id}/transcode`, data),
    feed: (params?: Record<string, unknown>) => api.get('/api/media/feed', { params }),
    view: (id: string) => api.post(`/api/media/${id}/view`),
    like: (id: string) => api.post(`/api/media/${id}/like`),
    comment: (id: string, data: Record<string, unknown>) => api.post(`/api/media/${id}/comment`, data),
    comments: (id: string) => api.get(`/api/media/${id}/comments`),
    delete: (id: string) => api.delete(`/api/media/${id}`),
  },

  // ---- Game API ----
  game: {
    profile: () => api.get('/api/game/profile'),
    achievements: () => api.get('/api/game/achievements'),
    challenges: () => api.get('/api/game/challenges'),
    leaderboard: () => api.get('/api/game/leaderboard'),
    completeQuest: (questId: string, xpReward?: number) =>
      api.post(`/api/game/quests/${questId}/complete`, { xpReward: xpReward || 100 }),
  },

  // ---- Generic Lens Artifact API + Manifest ----
  lens: {
    list: (domain: string, params?: { type?: string; search?: string; tags?: string; status?: string; limit?: number; offset?: number }) =>
      api.get(`/api/lens/${domain}`, { params }),
    // Q79: the export read — artifacts (scaffolding excluded) merged with
    // the domain's state-resident records when it has an export provider.
    exportList: (domain: string, params?: { limit?: number }) =>
      api.get(`/api/lens/${domain}/export`, { params }),
    get: (domain: string, id: string) =>
      api.get(`/api/lens/${domain}/${id}`),
    create: (domain: string, data: { type: string; title?: string; data?: Record<string, unknown>; meta?: Record<string, unknown> }) =>
      api.post(`/api/lens/${domain}`, data),
    update: (domain: string, id: string, data: { title?: string; data?: Record<string, unknown>; meta?: Record<string, unknown> }) =>
      api.put(`/api/lens/${domain}/${id}`, data),
    delete: (domain: string, id: string) =>
      api.delete(`/api/lens/${domain}/${id}`),
    run: (domain: string, id: string, data: { action: string; params?: Record<string, unknown> }) =>
      api.post(`/api/lens/${domain}/${id}/run`, data),
    export: (domain: string, id: string, format?: string) =>
      api.get(`/api/lens/${domain}/${id}/export`, { params: { format: format || 'json' } }),
    bulkCreate: (domain: string, data: { type: string; items: Array<{ title?: string; data?: Record<string, unknown>; meta?: Record<string, unknown> }> }) =>
      api.post(`/api/lens/${domain}/bulk`, data),
    manifest: (domain: string) => api.get(`/api/lens/manifest/${domain}`),
    runDomain: (domain: string, action: string, input?: Record<string, unknown>) =>
      api.post('/api/lens/run', { domain, action, ...input }),
  },

  // ---- Autogen Pipeline (v5.3.0+) ----
  pipeline: {
    run: (data?: { variant?: string; seed?: string; dryRun?: boolean }) =>
      api.post('/api/macros/run', { domain: 'emergent', name: 'pipeline.run', input: data }),
    metrics: () =>
      api.post('/api/macros/run', { domain: 'emergent', name: 'pipeline.metrics', input: {} }),
    selectIntent: (data?: { variant?: string }) =>
      api.post('/api/macros/run', { domain: 'emergent', name: 'pipeline.selectIntent', input: data }),
    dream: (seed?: string) => api.post('/api/dream', { seed }),
    autogen: () => api.post('/api/autogen', {}),
    evolution: (data?: { threshold?: number; minCluster?: number }) =>
      api.post('/api/evolution', data),
    synthesize: (data?: { megaIds?: string[] }) =>
      api.post('/api/synthesize', data),
  },

  // ---- Empirical Gates (v5.4.0+) ----
  empirical: {
    info: () =>
      api.post('/api/macros/run', { domain: 'emergent', name: 'empirical.info', input: {} }),
    math: (expression: string) =>
      api.post('/api/macros/run', { domain: 'emergent', name: 'empirical.math', input: { expression } }),
    parseUnits: (expr: string) =>
      api.post('/api/macros/run', { domain: 'emergent', name: 'empirical.parseUnits', input: { expr } }),
    convertUnits: (data: { value: number; from: string; to: string }) =>
      api.post('/api/macros/run', { domain: 'emergent', name: 'empirical.convertUnits', input: data }),
    checkUnits: (data: { lhs: string; rhs: string }) =>
      api.post('/api/macros/run', { domain: 'emergent', name: 'empirical.checkUnits', input: data }),
    constants: () =>
      api.post('/api/macros/run', { domain: 'emergent', name: 'empirical.constants', input: {} }),
    scanText: (text: string | string[]) =>
      api.post('/api/macros/run', { domain: 'emergent', name: 'empirical.scanText', input: { text } }),
  },

  // ---- Capability Bridge (v5.5.0+) ----
  bridge: {
    info: () =>
      api.post('/api/macros/run', { domain: 'emergent', name: 'bridge.info', input: {} }),
    beacon: () =>
      api.post('/api/macros/run', { domain: 'emergent', name: 'bridge.beacon', input: {} }),
    dedupGate: (candidate: { title: string; tags?: string[]; claims?: string[] }) =>
      api.post('/api/macros/run', { domain: 'emergent', name: 'bridge.dedupGate', input: { candidate } }),
    dedupScan: (data?: { threshold?: number; windowSize?: number }) =>
      api.post('/api/macros/run', { domain: 'emergent', name: 'bridge.dedupScan', input: data }),
    lensScope: (artifact: Record<string, unknown>, operation: string) =>
      api.post('/api/macros/run', { domain: 'emergent', name: 'bridge.lensScope', input: { artifact, operation } }),
    lensValidate: (artifact: Record<string, unknown>) =>
      api.post('/api/macros/run', { domain: 'emergent', name: 'bridge.lensValidate', input: { artifact } }),
    strategyHints: (domain?: string) =>
      api.post('/api/macros/run', { domain: 'emergent', name: 'bridge.strategyHints', input: { domain } }),
    heartbeatTick: () =>
      api.post('/api/macros/run', { domain: 'emergent', name: 'bridge.heartbeatTick', input: {} }),
  },

  // ---- Scope Operations (v5.2.0+) ----
  scope: {
    metrics: () => api.get('/api/scope/metrics'),
    dtus: (scope: string, params?: { limit?: number; offset?: number }) =>
      api.get(`/api/scope/dtus/${scope}`, { params }),
    promote: (data: { dtuId: string; targetScope: string; reason?: string }) =>
      api.post('/api/scope/promote', data),
    validateGlobal: (data: { dtuId: string }) =>
      api.post('/api/scope/validate-global', data),
    overrides: () => api.get('/api/scope/overrides'),
  },

  // ---- Emergent Schema & System ----
  emergent: {
    schema: () =>
      api.post('/api/macros/run', { domain: 'emergent', name: 'schema', input: {} }),
    status: () => api.get('/api/emergent/status'),
    latticeBeacon: () => api.get('/api/lattice/beacon'),
    resonance: () => api.get('/api/lattice/resonance'),
  },

  // ---- Resonance Boundary Detection (resonance lens) ----
  // Distinct from `emergent.latticeBeacon`/`emergent.resonance` above (DTU-tier
  // counters + lattice homeostasis snapshot) — these hit the `resonance.*`
  // macros that compute the actual cross-domain boundary scan (frontier/
  // interior crispness, constraint gradient, coherence direction, and the
  // ranked cross-domain invariant-alignment pairs the lens visualizes).
  resonance: {
    boundary: (params?: { window?: number; pairsOffset?: number; pairsLimit?: number }) =>
      api.get('/api/resonance/boundary', { params }),
    scan: (params?: { window?: number }) =>
      api.post('/api/resonance/scan', params || {}),
    history: (params?: { limit?: number }) =>
      api.get('/api/resonance/history', { params }),
    // Lattice-wide homeostasis/repair-rate snapshot (register("lattice","resonance")) —
    // used for the resonance lens's Health tab meters.
    latticeHealth: () => api.get('/api/lattice/resonance'),
  },

  // ═══════════════════════════════════════════════════════════════════
  // ATLAS GLOBAL + PLATFORM v2
  // ═══════════════════════════════════════════════════════════════════

  atlas: {
    createDtu: (data: Record<string, unknown>) => api.post('/api/atlas/dtu', data),
    getDtu: (id: string) => api.get(`/api/atlas/dtu/${id}`),
    promoteDtu: (id: string, targetStatus: string, actor?: string) =>
      api.post(`/api/atlas/dtu/${id}/promote`, { targetStatus, actor }),
    addLink: (id: string, data: Record<string, unknown>) =>
      api.post(`/api/atlas/dtu/${id}/link`, data),
    search: (params: Record<string, unknown>) => api.get('/api/atlas/search', { params }),
    getEntity: (id: string) => api.get(`/api/atlas/entity/${id}`),
    registerEntity: (data: Record<string, unknown>) => api.post('/api/atlas/entity', data),
    getContradictions: (id: string) => api.get(`/api/atlas/contradictions/${id}`),
    explainScore: (id: string) => api.get(`/api/atlas/score-explain/${id}`),
    recomputeScores: (id: string) => api.post(`/api/atlas/dtu/${id}/recompute-scores`),
    metrics: () => api.get('/api/atlas/metrics'),
    domains: () => api.get('/api/atlas/domains'),
    // Anti-gaming
    antiGamingScan: (id: string) => api.get(`/api/atlas/antigaming/scan/${id}`),
    antiGamingMetrics: () => api.get('/api/atlas/antigaming/metrics'),
    // Autogen v2
    autogenRun: (data: Record<string, unknown>) => api.post('/api/atlas/autogen/run', data),
    autogenGetRun: (runId: string) => api.get(`/api/atlas/autogen/run/${runId}`),
    autogenAccept: (dtuId: string) => api.post(`/api/atlas/autogen/accept/${dtuId}`),
    autogenMerge: (dtuId: string, targetDtuId: string) =>
      api.post(`/api/atlas/autogen/merge/${dtuId}`, { targetDtuId }),
    autogenPropagate: (dtuId: string, maxHops?: number) =>
      api.post(`/api/atlas/autogen/propagate/${dtuId}`, { maxHops }),
    autogenMetrics: () => api.get('/api/atlas/autogen/metrics'),
    // Council
    councilResolve: (data: Record<string, unknown>) => api.post('/api/atlas/council/resolve', data),
    councilQueue: (params?: Record<string, unknown>) => api.get('/api/atlas/council/queue', { params }),
    councilRequestSources: (data: Record<string, unknown>) =>
      api.post('/api/atlas/council/request-sources', data),
    councilMerge: (data: Record<string, unknown>) => api.post('/api/atlas/council/merge', data),
    councilActions: (params?: Record<string, unknown>) => api.get('/api/atlas/council/actions', { params }),
    councilMetrics: () => api.get('/api/atlas/council/metrics'),
    // Chat Loose Mode
    chatRetrieve: (query: string, opts?: { limit?: number; policy?: string; minConfidence?: number }) =>
      api.post('/api/atlas/chat/retrieve', { query, ...opts }),
    chatSave: (content: Record<string, unknown>, ctx?: { actor?: string; sessionId?: string }) =>
      api.post('/api/atlas/chat/save', { content, ctx }),
    chatPublish: (content: Record<string, unknown>, ctx?: { actor?: string; sessionId?: string }) =>
      api.post('/api/atlas/chat/publish', { content, ctx }),
    chatList: (content: Record<string, unknown>, opts?: Record<string, unknown>, ctx?: Record<string, unknown>) =>
      api.post('/api/atlas/chat/list', { content, opts, ctx }),
    chatExchange: (sessionId: string, exchange: { query: string; contextCount?: number; hasGlobalRefs?: boolean; hasLocalRefs?: boolean }) =>
      api.post('/api/atlas/chat/exchange', { sessionId, exchange }),
    chatSession: (sessionId: string) => api.get(`/api/atlas/chat/session/${sessionId}`),
    chatMetrics: () => api.get('/api/atlas/chat/metrics'),
    // Rights & Citations
    rightsCheck: (userId: string, artifactId: string, action: string) =>
      api.post('/api/atlas/rights/check', { userId, artifactId, action }),
    rightsCitation: (artifactId: string) => api.get(`/api/atlas/rights/citation/${artifactId}`),
    rightsOrigin: (artifactId: string) => api.get(`/api/atlas/rights/origin/${artifactId}`),
    rightsVerify: (artifactId: string) => api.get(`/api/atlas/rights/verify/${artifactId}`),
    rightsTransfer: (artifactId: string, fromUserId: string, toUserId: string, action: string) =>
      api.post('/api/atlas/rights/transfer', { artifactId, fromUserId, toUserId, action }),
    rightsHash: (artifactId: string) => api.get(`/api/atlas/rights/hash/${artifactId}`),
    rightsMetrics: () => api.get('/api/atlas/rights/metrics'),
  },

  social: {
    upsertProfile: (data: Record<string, unknown>) => api.post('/api/social/profile', data),
    getProfile: (userId: string) => api.get(`/api/social/profile/${userId}`),
    listProfiles: (params?: Record<string, unknown>) => api.get('/api/social/profiles', { params }),
    follow: (followedId: string) => api.post('/api/social/follow', { followedId }),
    unfollow: (followedId: string) => api.post('/api/social/unfollow', { followedId }),
    getFollowers: (userId: string) => api.get(`/api/social/followers/${userId}`),
    getFollowing: (userId: string) => api.get(`/api/social/following/${userId}`),
    getFeed: (params?: Record<string, unknown>) => api.get('/api/social/feed', { params }),
    getTrending: (limit?: number) => api.get('/api/social/trending', { params: { limit } }),
    discover: (userId: string) => api.get(`/api/social/discover/${userId}`),
    publishDtu: (dtuId: string) => api.post(`/api/social/publish/${dtuId}`),
    unpublishDtu: (dtuId: string) => api.post(`/api/social/unpublish/${dtuId}`),
    cite: (citedDtuId: string, citingDtuId: string) =>
      api.post('/api/social/cite', { citedDtuId, citingDtuId }),
    getCitedBy: (dtuId: string) => api.get(`/api/social/cited-by/${dtuId}`),
    metrics: () => api.get('/api/social/metrics'),
    // Posts
    createPost: (data: Record<string, unknown>) => api.post('/api/social/post', data),
    getPost: (postId: string) => api.get(`/api/social/post/${postId}`),
    deletePost: (postId: string) => api.delete(`/api/social/post/${postId}`),
    getUserPosts: (userId: string, params?: Record<string, unknown>) =>
      api.get(`/api/social/posts/user/${userId}`, { params }),
    // Reactions, Comments, Shares
    react: (data: { postId: string; type?: string }) => api.post('/api/social/react', data),
    getReactions: (postId: string) => api.get(`/api/social/reactions/${postId}`),
    comment: (data: { postId: string; content: string; parentCommentId?: string }) =>
      api.post('/api/social/comment', data),
    deleteComment: (postId: string, commentId: string) =>
      api.delete(`/api/social/comment/${postId}/${commentId}`),
    getComments: (postId: string, params?: Record<string, unknown>) =>
      api.get(`/api/social/comments/${postId}`, { params }),
    share: (data: { postId: string; commentary?: string }) => api.post('/api/social/share', data),
    getShares: (postId: string) => api.get(`/api/social/shares/${postId}`),
    // Bookmarks
    bookmark: (data: { postId: string }) => api.post('/api/social/bookmark', data),
    getBookmarks: (params?: Record<string, unknown>) => api.get('/api/social/bookmarks', { params }),
    // Feeds
    getForYouFeed: (params?: Record<string, unknown>) => api.get('/api/social/feed/foryou', { params }),
    getFollowingFeed: (params?: Record<string, unknown>) => api.get('/api/social/feed/following', { params }),
    getExploreFeed: (params?: Record<string, unknown>) => api.get('/api/social/feed/explore', { params }),
    // DMs
    sendDM: (data: { toUserId: string; content: string; mediaUrl?: string }) =>
      api.post('/api/social/dm', data),
    getConversations: () => api.get('/api/social/dm/conversations'),
    getMessages: (conversationId: string, params?: Record<string, unknown>) =>
      api.get(`/api/social/dm/${conversationId}`, { params }),
    markDMRead: (conversationId: string) => api.post(`/api/social/dm/${conversationId}/read`),
    // Notifications
    getNotifications: (params?: Record<string, unknown>) =>
      api.get('/api/social/notifications', { params }),
    markNotificationRead: (id: string) => api.post(`/api/social/notifications/${id}/read`),
    markAllNotificationsRead: () => api.post('/api/social/notifications/read-all'),
    getUnreadCount: () => api.get('/api/social/notifications/count'),
    deleteNotification: (id: string) => api.delete(`/api/social/notifications/${id}`),
    // Stories
    getStories: (params?: Record<string, unknown>) => api.get('/api/social/stories', { params }),
    viewStory: (storyId: string) => api.post(`/api/social/stories/${storyId}/view`),
    // Polls
    votePoll: (data: { postId: string; optionIndex: number }) => api.post('/api/social/poll/vote', data),
    getPollResults: (postId: string) => api.get(`/api/social/poll/${postId}`),
    // Topics
    getTrendingTopics: (params?: Record<string, unknown>) =>
      api.get('/api/social/topics/trending', { params }),
    getPostsByTopic: (topic: string, params?: Record<string, unknown>) =>
      api.get(`/api/social/topics/${topic}`, { params }),
    // Groups
    createGroup: (data: Record<string, unknown>) => api.post('/api/social/group', data),
    joinGroup: (groupId: string) => api.post(`/api/social/group/${groupId}/join`),
    leaveGroup: (groupId: string) => api.post(`/api/social/group/${groupId}/leave`),
    getGroupFeed: (groupId: string, params?: Record<string, unknown>) =>
      api.get(`/api/social/group/${groupId}/feed`, { params }),
    postToGroup: (groupId: string, data: Record<string, unknown>) =>
      api.post(`/api/social/group/${groupId}/post`, data),
    listGroups: (params?: Record<string, unknown>) => api.get('/api/social/groups', { params }),
    getGroupMembers: (groupId: string) => api.get(`/api/social/group/${groupId}/members`),
    // Analytics
    getCreatorAnalytics: () => api.get('/api/social/analytics/creator'),
    getPostAnalytics: (postId: string) => api.get(`/api/social/analytics/post/${postId}`),
    // Streak
    getStreak: () => api.get('/api/social/streak'),
    // Commerce
    tagListing: (data: { postId: string; listingId: string }) =>
      api.post('/api/social/commerce/tag', data),
    getPostSales: (postId: string) => api.get(`/api/social/commerce/post/${postId}/sales`),
    getPostEarnings: (postId: string) => api.get(`/api/social/commerce/post/${postId}/earnings`),
    // Pin
    pin: (data: { postId: string }) => api.post('/api/social/pin', data),
    unpin: (postId: string) => api.delete(`/api/social/pin/${postId}`),
    getPinnedPosts: (userId: string) => api.get(`/api/social/pins/${userId}`),
    // Watch time
    recordWatchTime: (data: { postId: string; durationMs: number }) =>
      api.post('/api/social/watchtime', data),
    // Scheduling
    schedulePost: (data: Record<string, unknown>) => api.post('/api/social/schedule', data),
    getScheduledPosts: () => api.get('/api/social/scheduled'),
    cancelScheduledPost: (postId: string) => api.delete(`/api/social/scheduled/${postId}`),
  },

  collab: {
    createWorkspace: (data: Record<string, unknown>) => api.post('/api/collab/workspace', data),
    getWorkspace: (id: string) => api.get(`/api/collab/workspace/${id}`),
    listWorkspaces: () => api.get('/api/collab/workspaces'),
    addMember: (workspaceId: string, userId: string, role?: string) =>
      api.post(`/api/collab/workspace/${workspaceId}/member`, { userId, role }),
    removeMember: (workspaceId: string, userId: string) =>
      api.delete(`/api/collab/workspace/${workspaceId}/member/${userId}`),
    addDtu: (workspaceId: string, dtuId: string) =>
      api.post(`/api/collab/workspace/${workspaceId}/dtu`, { dtuId }),
    addComment: (dtuId: string, text: string, parentCommentId?: string) =>
      api.post('/api/collab/comment', { dtuId, text, parentCommentId }),
    getComments: (dtuId: string, tree?: boolean) =>
      api.get(`/api/collab/comments/${dtuId}`, { params: { tree } }),
    editComment: (id: string, text: string) => api.put(`/api/collab/comment/${id}`, { text }),
    resolveComment: (id: string) => api.post(`/api/collab/comment/${id}/resolve`),
    proposeRevision: (dtuId: string, changes: Record<string, unknown>, reason?: string) =>
      api.post('/api/collab/revision', { dtuId, changes, reason }),
    getRevisions: (dtuId: string) => api.get(`/api/collab/revisions/${dtuId}`),
    voteRevision: (id: string, vote: 'approve' | 'reject') =>
      api.post(`/api/collab/revision/${id}/vote`, { vote }),
    applyRevision: (id: string) => api.post(`/api/collab/revision/${id}/apply`),
    startEditSession: (dtuId: string) => api.post(`/api/collab/edit-session/${dtuId}/start`),
    recordEdit: (dtuId: string, field: string, oldValue: unknown, newValue: unknown) =>
      api.post(`/api/collab/edit-session/${dtuId}/edit`, { field, oldValue, newValue }),
    endEditSession: (dtuId: string) => api.post(`/api/collab/edit-session/${dtuId}/end`),
    metrics: () => api.get('/api/collab/metrics'),
  },

  rbac: {
    createOrg: (data: Record<string, unknown>) => api.post('/api/rbac/org', data),
    getOrg: (orgId: string) => api.get(`/api/rbac/org/${orgId}`),
    assignRole: (orgId: string, userId: string, role: string) =>
      api.post('/api/rbac/role', { orgId, userId, role }),
    revokeRole: (orgId: string, userId: string) =>
      api.delete('/api/rbac/role', { data: { orgId, userId } }),
    getRole: (orgId: string, userId: string) => api.get(`/api/rbac/role/${orgId}/${userId}`),
    getMembers: (orgId: string) => api.get(`/api/rbac/members/${orgId}`),
    getPermissions: (orgId: string, userId: string) =>
      api.get(`/api/rbac/permissions/${orgId}/${userId}`),
    checkPermission: (orgId: string, userId: string, permission: string) =>
      api.post('/api/rbac/check-permission', { orgId, userId, permission }),
    assignOrgLens: (orgId: string, lensId: string) =>
      api.post('/api/rbac/org-lens', { orgId, lensId }),
    getOrgLenses: (orgId: string) => api.get(`/api/rbac/org-lenses/${orgId}`),
    exportAudit: (orgId: string, params?: Record<string, unknown>) =>
      api.get(`/api/rbac/audit-export/${orgId}`, { params }),
    metrics: () => api.get('/api/rbac/metrics'),
  },

  analytics: {
    dashboard: () => api.get('/api/analytics/dashboard'),
    personal: (userId: string) => api.get(`/api/analytics/personal/${userId}`),
    growth: (period?: string) => api.get('/api/analytics/growth', { params: { period } }),
    citations: (limit?: number) => api.get('/api/analytics/citations', { params: { limit } }),
    marketplace: () => api.get('/api/analytics/marketplace'),
    density: () => api.get('/api/analytics/density'),
    atlasDomains: () => api.get('/api/analytics/atlas-domains'),
  },

  webhooks: {
    register: (data: CreateWebhookRequest) => api.post('/api/webhooks', data),
    list: () => api.get('/api/webhooks'),
    get: (id: string) => api.get(`/api/webhooks/${id}`),
    delete: (id: string) => api.delete(`/api/webhooks/${id}`),
    deactivate: (id: string) => api.post(`/api/webhooks/${id}/deactivate`),
    toggle: (id: string) => api.post(`/api/webhooks/${id}/toggle`),
    deliveries: (id: string) => api.get(`/api/webhooks/${id}/deliveries`),
    metrics: () => api.get('/api/webhooks-metrics'),
  },

  compliance: {
    tagRegion: (resourceId: string, region: string) =>
      api.post('/api/compliance/region-tag', { resourceId, region }),
    getRegion: (resourceId: string) => api.get(`/api/compliance/region/${resourceId}`),
    setExportControls: (resourceId: string, controls: Record<string, unknown>) =>
      api.post('/api/compliance/export-controls', { resourceId, ...controls }),
    checkExport: (resourceId: string, format?: string) =>
      api.post('/api/compliance/check-export', { resourceId, format }),
    exportData: (resourceId: string, format?: string) =>
      api.post('/api/compliance/export', { resourceId, format }),
    createPartition: (orgId: string, config?: Record<string, unknown>) =>
      api.post('/api/compliance/partition', { orgId, ...config }),
    getPartition: (orgId: string) => api.get(`/api/compliance/partition/${orgId}`),
    setRetention: (orgId: string, policy: Record<string, unknown>) =>
      api.post('/api/compliance/retention', { orgId, ...policy }),
    getRetention: (orgId: string) => api.get(`/api/compliance/retention/${orgId}`),
    getLog: (params?: Record<string, unknown>) => api.get('/api/compliance/log', { params }),
    status: () => api.get('/api/compliance/status'),
  },

  onboarding: {
    start: () => api.post('/api/onboarding/start'),
    progress: (userId: string) => api.get(`/api/onboarding/progress/${userId}`),
    completeStep: (stepId: string, metadata?: Record<string, unknown>) =>
      api.post('/api/onboarding/complete-step', { stepId, metadata }),
    skip: () => api.post('/api/onboarding/skip'),
    hints: (userId: string) => api.get(`/api/onboarding/hints/${userId}`),
    metrics: () => api.get('/api/onboarding/metrics'),
  },

  efficiency: {
    dashboard: () => api.get('/api/efficiency/dashboard'),
    history: (period?: string) => api.get('/api/efficiency/history', { params: { period } }),
    recordReuse: (operation: string, details?: Record<string, unknown>) =>
      api.post('/api/efficiency/record-reuse', { operation, details }),
    recordLlmCall: (operation: string, details?: Record<string, unknown>) =>
      api.post('/api/efficiency/record-llm-call', { operation, details }),
  },

  // Three-Brain Cognitive Architecture
  brain: {
    /** Get status of all three brains (conscious, subconscious, utility) */
    status: () => api.get('/api/brain/status'),

    /** Health check all three brains */
    health: () => api.get('/api/brain/health'),

    /** Call the utility brain for lens-specific AI tasks */
    utilityCall: (data: { action: string; lens: string; data?: Record<string, unknown> }) =>
      api.post('/api/utility/call', data),

    /** Direct conscious brain chat (bypasses normal chat pipeline) */
    consciousChat: (message: string, lens?: string) =>
      api.post('/api/brain/conscious/chat', { message, lens }),

    /** Trigger a subconscious task (admin only) */
    subconsciousTask: (taskType: 'autogen' | 'dream' | 'evolution' | 'synthesis' | 'birth', domain?: string) =>
      api.post('/api/brain/subconscious/task', { taskType, domain }),

    /** Entity explores a lens via utility brain */
    entityExplore: (entityId: string, lens: string) =>
      api.post('/api/brain/entity/explore', { entityId, lens }),
  },

  // ---- Entity Growth, Exploration & Hive ----
  entityGrowth: {
    /** Get full growth dashboard data for all entities */
    dashboard: () => api.get('/api/entity-growth/dashboard'),

    /** Get a single entity growth profile */
    get: (entityId: string) => api.get(`/api/entity-growth/${entityId}`),

    /** Birth a new entity */
    birth: (species?: string, lineage?: string) =>
      api.post('/api/entity-growth/birth', { species, lineage }),

    /** Get full entity profile with body, emotions, economy, death risk */
    fullProfile: (entityId: string) => api.get(`/api/entity-growth/${entityId}/full-profile`),

    /** Get entity earnings (Feature 6: Marketplace Participation) */
    earnings: (entityId: string) => api.get(`/api/entity/${entityId}/earnings`),

    /** Get entity lifecycle events (Feature 8: Lifecycle Display) */
    lifecycle: (entityId: string) => api.get(`/api/entity/${entityId}/lifecycle`),

    /** Entity creates a social post (Feature 12: Cross-Substrate Social) */
    createPost: (entityId: string, content: string, tags?: string[]) =>
      api.post(`/api/entity/${entityId}/post`, { content, tags }),
  },

  /** Death Registry & Memorials */
  deaths: {
    /** List all death records */
    registry: () => api.get('/api/deaths/registry'),

    /** Get all memorials for deceased entities */
    memorials: () => api.get('/api/deaths/memorials'),
  },

  exploration: {
    /** Get web exploration metrics */
    metrics: () => api.get('/api/entity-exploration/metrics'),

    /** Get curated exploration sources */
    sources: () => api.get('/api/entity-exploration/sources'),
  },

  hive: {
    /** Get hive cascade metrics */
    metrics: () => api.get('/api/hive/metrics'),

    /** Get cascade limits configuration */
    limits: () => api.get('/api/hive/limits'),
  },

  // ---- Semantic Intelligence Layer ----
  embeddings: {
    /** Get embedding subsystem status */
    status: () => api.get('/api/embeddings/status'),
  },

  semanticSearch: {
    /** Semantic search across DTU substrate */
    search: (q: string, opts?: { lens?: string; limit?: number }) =>
      api.get('/api/dtus/search/semantic', { params: { q, ...opts } }),

    /** Get cross-domain connections for a DTU */
    connections: (dtuId: string, limit?: number) =>
      api.get(`/api/dtus/${dtuId}/connections`, { params: { limit } }),
  },

  cache: {
    /** Get semantic cache stats */
    stats: () => api.get('/api/cache/stats'),

    /** Record user satisfaction for cached response */
    satisfaction: (lens: string | null, satisfied: boolean) =>
      api.post('/api/cache/satisfaction', { lens, satisfied }),
  },

  distillation: {
    /** Get knowledge distillation stats */
    stats: () => api.get('/api/distillation/stats'),
  },

  precompute: {
    /** Get predictive pre-computation stats */
    stats: () => api.get('/api/precompute/stats'),
  },

  modelOptimizer: {
    /** Assess all lenses for model recommendations */
    lenses: () => api.get('/api/model-optimizer/lenses'),

    /** Assess a single lens */
    lens: (lens: string) => api.get(`/api/model-optimizer/lens/${lens}`),

    /** Get model optimizer stats */
    stats: () => api.get('/api/model-optimizer/stats'),
  },

  affectIntelligence: {
    /** Get system-wide affect state (aggregate sentiment) */
    system: () => api.get('/api/affect/system'),
  },

  economics: {
    /** Get current period economics */
    current: (hours?: number) => api.get('/api/economics/current', { params: { hours } }),

    /** Get cost-per-user trend */
    trend: (days?: number) => api.get('/api/economics/trend', { params: { days } }),

    /** Get cost projections at scale */
    projection: (users?: number) => api.get('/api/economics/projection', { params: { users } }),
  },

  intelligence: {
    /** Get combined intelligence dashboard data */
    dashboard: () => api.get('/api/intelligence/dashboard'),
  },

  selfHealing: {
    /** Flag a DTU as problematic for self-healing */
    flag: (dtuId: string, rating?: number, correction?: string) =>
      api.post('/api/heal/flag', { dtuId, rating, correction }),

    /** Get self-healing stats */
    stats: () => api.get('/api/heal/stats'),

    /** Assess DTU freshness */
    freshness: (lens?: string, maxAgeDays?: number) =>
      api.get('/api/heal/freshness', { params: { lens, maxAgeDays } }),
  },

  skillGaps: {
    /** Get detected knowledge gaps */
    gaps: () => api.get('/api/skill/gaps'),
  },

  // ── New Cognitive Systems ────────────────────────────────────────

  /** Selective Forgetting Engine */
  forgetting: {
    status: () => api.get('/api/admin/forgetting/status'),
    candidates: () => api.get('/api/admin/forgetting/candidates'),
    run: () => api.post('/api/admin/forgetting/run', {}),
    protect: (dtuId: string) => api.post('/api/admin/forgetting/protect', { dtuId }),
    unprotect: (dtuId: string) => api.post('/api/admin/forgetting/unprotect', { dtuId }),
    history: (n = 20) => api.get(`/api/admin/forgetting/history?limit=${n}`),
  },

  /** Civilization Attention Allocator */
  attentionAlloc: {
    status: () => api.get('/api/admin/attention/status'),
    focus: (domain: string, weight: number, minutes?: number) =>
      api.post('/api/admin/attention/focus', { domain, weight, minutes }),
    unfocus: () => api.post('/api/admin/attention/unfocus', {}),
    history: () => api.get('/api/admin/attention/history'),
  },

  /** App Maker */
  apps: {
    list: () => api.get('/api/apps'),
    get: (id: string) => api.get(`/api/apps/${id}`),
    create: (spec: Record<string, unknown>) => api.post('/api/apps', spec),
    validate: (id: string) => api.post(`/api/apps/${id}/validate`, {}),
    promote: (id: string) => api.post(`/api/apps/${id}/promote`, {}),
  },

  /** Reality Explorer */
  explore: {
    run: (domain: string, constraints: Record<string, unknown>) =>
      api.post('/api/explore', { domain, constraints }),
    history: () => api.get('/api/explore/history'),
  },

  /** Repair (extended) */
  repairExtended: {
    fullStatus: () => api.get('/api/admin/repair/full-status'),
    forceCycle: () => api.post('/api/admin/repair/force-cycle', {}),
    execute: (executor: string, context?: Record<string, unknown>) =>
      api.post(`/api/admin/repair/execute/${executor}`, { context }),
    networkStatus: () => api.get('/api/admin/repair/network-status'),
    /** OP1 — Repair Cortex operator console deepening. */
    heartbeatStats: () => api.get('/api/admin/heartbeat-stats'),
    detections: () => api.get('/api/admin/repair/detections'),
    runDetectorSweep: () => api.post('/api/admin/repair/detections/run', {}),
    remediations: {
      list: () => api.get('/api/admin/repair/remediations'),
      approve: (id: string) => api.post(`/api/admin/repair/remediations/${id}/approve`, {}),
      apply: (id: string) => api.post(`/api/admin/repair/remediations/${id}/apply`, {}),
      reject: (id: string, reason?: string) =>
        api.post(`/api/admin/repair/remediations/${id}/reject`, { reason }),
    },
  },

  /** Promotion Pipeline */
  promotion: {
    queue: () => api.get('/api/admin/promotion/queue'),
    approve: (id: string) => api.post(`/api/admin/promotion/${id}/approve`, {}),
    reject: (id: string, reason: string) =>
      api.post(`/api/admin/promotion/${id}/reject`, { reason }),
    history: () => api.get('/api/admin/promotion/history'),
    /** Shadow DTU promotion endpoints */
    shadowPending: () => api.get('/api/dtus/shadow/pending'),
    promoteShadow: (id: string, force?: boolean) =>
      api.post(`/api/dtus/${id}/promote`, { force: !!force }),
    promotionQueue: () => api.get('/api/dtus/promotion/queue'),
  },

  /** Breakthrough Clusters */
  breakthrough: {
    list: () => api.get('/api/breakthrough/list'),
    status: (clusterId: string) => api.get(`/api/breakthrough/status/${clusterId}`),
    metrics: () => api.get('/api/breakthrough/metrics'),
    dtus: (clusterId: string) => api.get(`/api/breakthrough/dtus/${clusterId}`),
    init: (clusterId: string) => api.post(`/api/breakthrough/init/${clusterId}`, {}),
    research: (clusterId: string) => api.post(`/api/breakthrough/research/${clusterId}`, {}),
  },

  /** Entity Emergence Detection */
  entityEmergence: {
    status: () => api.get('/api/entity-emergence/status'),
    scan: () => api.get('/api/entity-emergence/scan'),
  },

  /** Meta-Derivation Engine */
  metaDerivation: {
    status: () => api.get('/api/meta-derivation/status'),
    invariants: () => api.get('/api/meta-derivation/invariants'),
    convergences: () => api.get('/api/meta-derivation/convergences'),
  },

  /** Culture Layer */
  culture: {
    status: () => api.get('/api/culture/status'),
  },

  /** Foundation — Sovereignty modules */
  foundation: {
    status: () => api.get('/api/foundation/status'),
    senseReadings: (limit = 50) => api.get('/api/foundation/sense/readings', { params: { limit } }),
    sensePatterns: () => api.get('/api/foundation/sense/patterns'),
    energyMap: () => api.get('/api/foundation/energy/map'),
    energyGrid: () => api.get('/api/foundation/energy/grid'),
    spectrumMap: () => api.get('/api/foundation/spectrum/map'),
    spectrumAvailable: (limit = 50) => api.get('/api/foundation/spectrum/available', { params: { limit } }),
    emergencyStatus: () => api.get('/api/foundation/emergency/status'),
    neuralReadiness: () => api.get('/api/foundation/neural/readiness'),
    protocolStats: () => api.get('/api/foundation/protocol/stats'),
  },

  /** Atlas Tomography — Spatial mapping and signals */
  atlasTomography: {
    tile: (lat: number, lng: number) => api.get('/api/atlas/tile', { params: { lat, lng } }),
    coverage: () => api.get('/api/atlas/coverage'),
    material: (lat: number, lng: number) => api.get('/api/atlas/material', { params: { lat, lng } }),
    volume: (bounds: { lat_min: number; lat_max: number; lng_min: number; lng_max: number }, tier = 'PUBLIC') =>
      api.get('/api/atlas/volume', { params: { ...bounds, tier } }),
    subsurface: (bounds: { lat_min: number; lat_max: number; lng_min: number; lng_max: number }) =>
      api.get('/api/atlas/subsurface', { params: bounds }),
    change: (params?: Record<string, unknown>) => api.get('/api/atlas/change', { params }),
    live: () => api.get('/api/atlas/live'),
    signalsTaxonomy: (category = 'all', limit = 50) =>
      api.get('/api/atlas/signals/taxonomy', { params: { category, limit } }),
    signalsUnknown: (limit = 50) => api.get('/api/atlas/signals/unknown', { params: { limit } }),
    signalsAnomalies: (limit = 50) => api.get('/api/atlas/signals/anomalies', { params: { limit } }),
    signalsSpectrum: () => api.get('/api/atlas/signals/spectrum'),
    signalsClassify: (payload: Record<string, unknown>) => api.post('/api/atlas/signals/classify', payload),
    privacyZones: (view: 'zones' | 'stats' | 'verify', params?: Record<string, unknown>) =>
      api.get('/api/atlas/privacy_zones', { params: { view, ...params } }),
    query: (payload: Record<string, unknown>) => api.post('/api/atlas/query', payload),
  },

  /** Qualia — Sensory / Body / Presence */
  qualia: {
    state: (entityId: string) => api.get(`/api/qualia/state/${entityId}`),
    summary: (entityId: string) => api.get(`/api/qualia/summary/${entityId}`),
    all: () => api.get('/api/qualia/all'),
    registry: () => api.get('/api/qualia/registry'),
    channels: (entityId: string) => api.get(`/api/qualia/senses/channels/${entityId}`),
    presence: (entityId: string) => api.get(`/api/qualia/presence/${entityId}`),
    embodiment: (entityId: string) => api.get(`/api/qualia/embodiment/${entityId}`),
    planetary: (entityId: string) => api.get(`/api/qualia/planetary/${entityId}`),
    senses: (entityId: string) => api.get(`/api/qualia/senses/${entityId}`),
  },

  // ═══════════════════════════════════════════════════════════════
  // MEGA SPEC: New API helpers for cross-domain features
  // ═══════════════════════════════════════════════════════════════

  /** Entity profiles */
  entity: {
    profile: (entityId: string) => api.get(`/api/entity/${entityId}/profile`),
    dashboard: () => api.get('/api/entity-economy/dashboard'),
  },

  /** Quality gate stats */
  quality: {
    stats: () => api.get('/api/quality/stats'),
    domain: (domain: string) => api.get(`/api/quality/domain/${domain}`),
  },

  /** Artifact streaming/download helpers */
  artifact: {
    streamUrl: (dtuId: string) => `/api/artifact/${dtuId}/stream`,
    downloadUrl: (dtuId: string) => `/api/artifact/${dtuId}/download`,
    thumbnailUrl: (dtuId: string) => `/api/artifact/${dtuId}/thumbnail`,
  },

  /** Marketplace browse + purchase with royalties */
  marketplaceBrowse: {
    browse: (params?: Record<string, unknown>) => api.get('/api/marketplace/browse', { params }),
    dtuBrowse: (params?: Record<string, unknown>) => api.get('/api/marketplace/dtu_browse', { params }),
    purchaseWithRoyalties: (dtuId: string) =>
      api.post('/api/marketplace/purchaseWithRoyalties', { dtuId }),
    royalties: (userId?: string) =>
      api.get(userId ? `/api/marketplace/royalties/${userId}` : '/api/marketplace/royalties'),
    megaComponents: (id: string) => api.get(`/api/marketplace/mega/${id}/components`),
    deltaPrice: (id: string, userId: string) =>
      api.get(`/api/marketplace/${id}/delta-price`, { params: { userId } }),
    purchase: (id: string, data: { buyerId: string; requestId?: string }) =>
      api.post(`/api/marketplace/${id}/purchase`, data),
  },

  /** Cognitive dreams */
  dreams: {
    list: (limit?: number) => api.get('/api/cognitive/dreams', { params: { limit } }),
  },

  /**
   * Admin: shadow vault + compression management, plus the admin lens's
   * own dashboard/metrics/logs. dashboard/metrics/logs wrap the
   * admin.{dashboard,metrics,logs} macros, which enforce requireAdminRole()
   * server-side and return a real 403 on denial (see server/routes/domain.js).
   * Do NOT substitute the public system/health, perf/metrics, or events/log
   * endpoints other lenses share — those are intentionally unauthenticated
   * and have a different response shape.
   */
  admin: {
    unshadow: (domain: string, count?: number) =>
      api.post('/api/admin/unshadow', { domain, count: count || 5 }),
    migrateCompression: () => api.post('/api/admin/migrate-compression'),
    compressionStats: () => api.get('/api/admin/compression-stats'),
    dashboard: () => api.get('/api/admin/dashboard'),
    metrics: () => api.get('/api/admin/metrics'),
    logs: (params?: { limit?: number; type?: string }) => api.get('/api/admin/logs', { params }),
  },

  /* sovereignty and council merged into their primary definitions above */

  /** Marketplace: scoped submit */
  marketplaceSubmit: {
    submit: (dtuId: string, price?: number) =>
      api.post('/api/marketplace/submit', { dtuId, price }),
  },

  /** User bookmarks — persist across sessions */
  bookmarks: {
    list: (domain?: string) =>
      api.get('/api/user/bookmarks', { params: domain ? { domain } : {} }).then(r => r.data),
    create: (data: { targetId: string; targetType: string; domain: string; metadata?: Record<string, unknown> }) =>
      api.post('/api/user/bookmarks', data).then(r => r.data),
    remove: (id: string) =>
      api.delete(`/api/user/bookmarks/${id}`).then(r => r.data),
  },
};

/**
 * Eagerly fetch CSRF token after successful login.
 * Call this immediately after login succeeds to ensure the CSRF cookie
 * is set before any state-changing requests. Silently ignores failures
 * since the 403 interceptor will retry on the first write request.
 */
export async function ensureCsrfToken(): Promise<void> {
  try {
    await api.get('/api/auth/csrf-token');
  } catch {
    // Non-fatal: the 403 retry handler will catch it on first write
    console.warn('[Auth] CSRF token pre-fetch failed — will retry on first write');
  }
}

/**
 * Safe wrapper for utility brain calls.
 * Returns a structured error instead of throwing on failure, rate limiting, or offline.
 */
export async function safeUtilityCall(action: string, lens: string, data: Record<string, unknown> = {}) {
  try {
    const res = await api.post('/api/utility/call', { action, lens, data });
    return res.data;
  } catch (err) {
    if (axios.isAxiosError(err)) {
      const status = err.response?.status;
      if (status === 429) {
        return { error: 'Rate limit reached. Please wait a moment.', rateLimited: true };
      }
      if (status === 503) {
        const data = err.response?.data as { reason?: string; code?: string } | undefined;
        if (data?.reason === 'shutting_down' || data?.code === 'shutting_down') {
          return { error: 'Server restarting, try again.', offline: true };
        }
        return { error: 'AI features temporarily unavailable.', offline: true };
      }
      return { error: 'Something went wrong. Your data is safe.', status };
    }
    return { error: 'Connection lost. Reconnecting...', offline: true };
  }
}

// ============================================================================
// 12 NEW CAPABILITIES: API helpers
// ============================================================================

// Predictive substrate / morning brief
export const morningBrief = () => api.get('/api/brief/morning').then(r => r.data);
export const dismissPrediction = (dtuId: string) => api.post('/api/brief/dismiss', { dtuId }).then(r => r.data);

// Pipelines
export const executePipeline = (pipelineId: string, variables: Record<string, unknown>, sessionId?: string) =>
  api.post('/api/pipeline/execute', { pipelineId, variables, sessionId }).then(r => r.data);
export const pipelineExecutions = () => api.get('/api/pipeline/executions').then(r => r.data);

// Teaching
export const teachingExpertise = () => api.get('/api/teaching/expertise').then(r => r.data);

// Collaboration
export const createCollab = (inviteeId: string, domains: string[], description: string) =>
  api.post('/api/collab/create', { inviteeId, domains, description }).then(r => r.data);
export const acceptCollab = (id: string) => api.post(`/api/collab/${id}/accept`).then(r => r.data);
export const closeCollab = (id: string) => api.post(`/api/collab/${id}/close`).then(r => r.data);
export const activeCollabs = () => api.get('/api/collab/active').then(r => r.data);

// API keys
export const createApiKey = (name: string) => api.post('/api/v1/keys/create', { name }).then(r => r.data);
export const listApiKeys = () => api.get('/api/v1/keys').then(r => r.data);
export const revokeApiKey = (keyId: string) => api.delete(`/api/v1/keys/${keyId}`).then(r => r.data);
export const apiDocs = () => api.get('/api/v1/docs').then(r => r.data);

// Personal agent
export const createAgent = () => api.post('/api/agent/create').then(r => r.data);
export const agentStatus = () => api.get('/api/agent/status').then(r => r.data);
export const agentTick = () => api.post('/api/agent/tick').then(r => r.data);
export const configureAgent = (config: Record<string, unknown>) => api.put('/api/agent/config', config).then(r => r.data);

// Knowledge inheritance
export const createBequest = (recipientEmail: string, domains: string[] | 'all', message?: string) =>
  api.post('/api/inheritance/create-bequest', { recipientEmail, domains, message }).then(r => r.data);
export const claimBequest = (bequestId: string) => api.post('/api/inheritance/claim', { bequestId }).then(r => r.data);
export const revokeBequest = (bequestId: string) => api.post('/api/inheritance/revoke', { bequestId }).then(r => r.data);
export const listBequests = () => api.get('/api/inheritance/bequests').then(r => r.data);

// Organizations
export const createOrg = (name: string, domains?: string[]) => api.post('/api/org/create', { name, domains }).then(r => r.data);
export const orgInvite = (orgId: string, email: string, role?: string) =>
  api.post(`/api/org/${orgId}/invite`, { email, role }).then(r => r.data);
export const joinOrg = (inviteId: string) => api.post(`/api/org/${inviteId}/join`, { inviteId }).then(r => r.data);
export const orgPromote = (orgId: string, dtuId: string) => api.post(`/api/org/${orgId}/promote`, { dtuId }).then(r => r.data);
export const listOrgs = () => api.get('/api/org/list').then(r => r.data);

// Quality thresholds
export const qualityThresholds = (domain?: string) =>
  domain ? api.get(`/api/quality/thresholds/${domain}`).then(r => r.data) : api.get('/api/quality/thresholds').then(r => r.data);

// Substrate export/import
export const exportSubstrate = () => api.get('/api/substrate/export', { responseType: 'arraybuffer' });
export const importSubstrate = (data: ArrayBuffer) => api.post('/api/substrate/import', data, {
  headers: { 'Content-Type': 'application/gzip' },
}).then(r => r.data);

// Flywheel
export const flywheelMetrics = () => api.get('/api/flywheel/metrics').then(r => r.data);
export const flywheelHistory = () => api.get('/api/flywheel/history').then(r => r.data);

// Research
export const conductResearch = (topic: string) => api.post('/api/research/conduct', { topic }).then(r => r.data);

// Shared Instance Conversations
export const createSharedSession = (inviteUserIds: string[], sharingDomains?: string[], sharingLevel?: string) =>
  api.post('/api/shared-session/create', { inviteUserIds, sharingDomains, sharingLevel }).then(r => r.data);
export const joinSharedSession = (sessionId: string, sharingDomains?: string[], sharingLevel?: string) =>
  api.post(`/api/shared-session/${sessionId}/join`, { sharingDomains, sharingLevel }).then(r => r.data);
export const sharedSessionInviteDetails = (sessionId: string) =>
  api.get(`/api/shared-session/${sessionId}/invite-details`).then(r => r.data);
export const sharedSessionChat = (sessionId: string, message: string, lens?: string) =>
  api.post(`/api/shared-session/${sessionId}/chat`, { message, lens }).then(r => r.data);
export const shareSessionDTU = (sessionId: string, dtuId: string) =>
  api.post(`/api/shared-session/${sessionId}/share-dtu`, { dtuId }).then(r => r.data);
export const sharedSessionRunAction = (sessionId: string, lens: string, action: string, primarySubstrate?: string) =>
  api.post(`/api/shared-session/${sessionId}/run-action`, { lens, action, primarySubstrate }).then(r => r.data);
export const saveSharedArtifact = (sessionId: string, dtuId: string) =>
  api.post(`/api/shared-session/${sessionId}/save-artifact`, { dtuId }).then(r => r.data);
export const endSharedSession = (sessionId: string) =>
  api.post(`/api/shared-session/${sessionId}/end`).then(r => r.data);
export const activeSharedSessions = () => api.get('/api/shared-session/active').then(r => r.data);
export const sharedSessionDetails = (sessionId: string) =>
  api.get(`/api/shared-session/${sessionId}`).then(r => r.data);

export default api;

// Re-export extended API helpers — these cover atlas, admin, brain, RBAC,
// compliance, physics, onboarding, species, federation, quests, plugins, etc.
export {
  atlasApi, adminApi, dtusApi, collabApi, socialApi, rbacApi,
  complianceApi, aiApi, brainApi, speciesApi, federationApi,
  questApi, onboardingApi, physicsApi, analyticsApi, systemApi, pluginsApi,
} from './helpers-extended';
