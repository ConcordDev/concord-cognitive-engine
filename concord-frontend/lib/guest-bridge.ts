/**
 * Non-React bridge for guest mode — GB-1536.
 *
 * lib/api/client.ts is not a React module, but its backstop needs two
 * things only the React tree can provide: whether this page is a guest
 * page, and a way to open the signup modal. The GuestProvider (lib/
 * guest.tsx) registers both here on mount; client.ts reads them
 * through this leaf module, so there is no import cycle and no React
 * dependency in the API layer.
 */

import { GUEST_READ_ACTIONS } from './guest-constants';
import { currentReturnTo } from './return-to';

let guestMode = false;
let authOpener: ((returnTo: string) => void) | null = null;

export function setGuestMode(value: boolean): void {
  guestMode = value;
}

export function isGuestMode(): boolean {
  return guestMode;
}

export function registerGuestAuthOpener(fn: ((returnTo: string) => void) | null): void {
  authOpener = fn;
}

/**
 * Open the signup modal for the current page. Falls back to the login
 * page (with from=) when no modal host is mounted — a guest is never
 * left with a dead click.
 */
export function openGuestAuth(returnTo?: string): void {
  const target = returnTo ?? currentReturnTo();
  if (authOpener) {
    authOpener(target);
    return;
  }
  if (typeof window !== 'undefined') {
    window.location.href = `/login?from=${encodeURIComponent(target)}`;
  }
}

/**
 * CB-1594: the API backstop must not open signup for a request nobody asked
 * for (a background write or a not-yet-mirrored read fired on mount). It
 * opens only for a gesture made ON THIS PAGE: the click on "Enter" that
 * brought a guest to /hub still counts as transient activation for a few
 * seconds after the client-side navigation, and treating it as an action
 * sent every guest straight to /register before they saw anything.
 * Where the browser has the User Activation API, the gesture must also
 * still be active (recent).
 */
let lastGestureAt = 0;
let routeKey = '';
let routeAt = 0;
let tracking = false;

function syncRoute(now: number): void {
  if (typeof window === 'undefined') return;
  const key = window.location.pathname + window.location.search;
  if (key !== routeKey) {
    routeKey = key;
    routeAt = now;
  }
}

function markGesture(event: Event): void {
  // A pending lens read can finish between pressing Home and the route
  // changing. Shell navigation isn't an action on the outgoing lens.
  if (event.target instanceof Element && event.target.closest('[data-app-navigation]')) {
    lastGestureAt = 0;
    return;
  }
  const now = Date.now();
  // A gesture belongs to the page it was made on: settle the route first.
  syncRoute(now - 1);
  lastGestureAt = now;
}

function ensureGestureTracking(): void {
  if (tracking || typeof window === 'undefined') return;
  tracking = true;
  syncRoute(Date.now());
  window.addEventListener('pointerdown', markGesture, true);
  window.addEventListener('keydown', markGesture, true);
}

ensureGestureTracking();

export function hasUserActivation(): boolean {
  if (typeof window === 'undefined') return true;
  ensureGestureTracking();
  syncRoute(Date.now());
  if (lastGestureAt === 0 || lastGestureAt < routeAt) return false;
  const ua = typeof navigator === 'undefined'
    ? undefined
    : (navigator as Navigator & { userActivation?: { isActive?: boolean } }).userActivation;
  if (!ua || typeof ua.isActive !== 'boolean') return true;
  return ua.isActive;
}

/**
 * Reads that only ever answer for an account. A guest page used to send them
 * anyway: every one came back 401, and together they spent most of the thirty
 * requests a minute a signed-out visitor gets, so the third app they opened
 * was refused. They are answered here instead, without a request.
 */
const ACCOUNT_ONLY_READS =
  /^(?:https?:\/\/[^/]+)?\/api\/(?:config\/client|auth\/age-status|guidance\/(?:first-win|suggestions)|tutorial\/first-cycle|push\/vapid-public-key|social\/(?:dm\/[a-z]+|feed\/following)|disputes\/my|chat\/sessions|local\/bindings)(?=[/?]|$)/;

export function isAccountOnlyRead(url: unknown): boolean {
  return typeof url === 'string' && ACCOUNT_ONLY_READS.test(url);
}

/**
 * Shown wherever a refused request's own words are shown, so it has to read well
 * alone. Some screens tell "signed out" from a failure by the words "sign up to".
 */
export const GUEST_BLOCKED_MESSAGE = 'Sign up to keep your own work here. It is free.';

/** Typed rejection for a guest action the client refused to send. */
export class GuestActionBlocked extends Error {
  readonly isGuestActionBlocked = true;
  readonly returnTo: string;
  constructor(returnTo: string) {
    super(GUEST_BLOCKED_MESSAGE);
    this.name = 'GuestActionBlocked';
    this.returnTo = returnTo;
  }
}

export function isGuestActionBlocked(err: unknown): err is GuestActionBlocked {
  return !!err && typeof err === 'object' && (err as { isGuestActionBlocked?: unknown }).isGuestActionBlocked === true;
}

/**
 * May this /api/lens/run body go to the server for a guest? Only the
 * guestRead mirror list — and the server re-checks against its own
 * spec registry, which is the authority.
 */
export function lensRunAllowedForGuest(body: unknown): boolean {
  if (!body || typeof body !== 'object') return false;
  const b = body as { domain?: unknown; action?: unknown };
  if (typeof b.domain !== 'string' || typeof b.action !== 'string') return false;
  return GUEST_READ_ACTIONS.has(`${b.domain}.${b.action}`);
}
