/**
 * Shell poll policy: how often an always-mounted poller may ask the server again.
 *
 * Measured 2026-11-28 (two guest tabs, headless Chromium, 18 lenses): the shell's
 * pollers fired on every lens even for a guest and kept firing after a 401, about
 * 31 requests per tab per minute. Production answered those tabs with 96× 503 and
 * 39× 429 out of ~4.7k responses: the polling itself was feeding the load shedder.
 *
 * Rules, in order:
 *   1. A poller that needs a session does not poll a guest (`isGuestMode()`).
 *   2. After a refusal that more asking cannot fix (401/403) or that says "slow down"
 *      (429/503), the next poll waits base × 2^n for n consecutive refusals, capped at
 *      MAX_BACKOFF_MS. One success resets it.
 *   3. A hidden tab does not poll. React Query already pauses `refetchInterval` while
 *      the document is hidden (refetchIntervalInBackground defaults to false); the
 *      raw-timer pollers use `usePolling` (hooks/usePolling.ts), which applies the same
 *      rule.
 */

import { isGuestMode } from '@/lib/guest-bridge';

export const BACKOFF_STATUSES: ReadonlySet<number> = new Set([401, 403, 429, 503]);
export const MAX_BACKOFF_MS = 30 * 60_000;

/** The HTTP status an error carries: axios (`err.response.status`) or our own `{ status }`. */
export function errorStatus(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const e = err as { status?: unknown; response?: { status?: unknown } };
  const s = typeof e.response?.status === 'number' ? e.response.status : e.status;
  return typeof s === 'number' ? s : undefined;
}

export interface PollState {
  /** The status of the last answer, if it was a refusal. */
  status?: number;
  /** How many answers in a row were refusals in BACKOFF_STATUSES. */
  refusals: number;
  /** The session is a guest (not signed in). */
  guest: boolean;
  /** The poller needs a session (most shell pollers do). */
  authRequired: boolean;
}

/** Milliseconds until the next poll, or false for "don't poll". Pure. */
export function nextPollDelay(baseMs: number, s: PollState): number | false {
  if (s.authRequired && s.guest) return false;
  if (s.status !== undefined && BACKOFF_STATUSES.has(s.status) && s.refusals > 0) {
    return Math.min(baseMs * 2 ** Math.min(s.refusals, 20), MAX_BACKOFF_MS);
  }
  return baseMs;
}

interface QueryLike {
  state: { error: unknown; errorUpdateCount: number; errorUpdatedAt: number; dataUpdatedAt: number };
}

// errorUpdateCount at the last success, per query: the difference is the refusal streak.
const errorsAtLastSuccess = new WeakMap<object, number>();

/**
 * A React Query `refetchInterval` that follows the shell poll policy.
 *
 *   useQuery({ queryKey, queryFn, refetchInterval: shellPoll(30_000), retry: shellRetry })
 */
export function shellPoll(baseMs: number, opts: { authRequired?: boolean } = {}) {
  const authRequired = opts.authRequired ?? true;
  return (query: QueryLike): number | false => {
    const st = query.state;
    if (st.dataUpdatedAt >= st.errorUpdatedAt) errorsAtLastSuccess.set(query, st.errorUpdateCount);
    const failing = st.errorUpdatedAt > st.dataUpdatedAt;
    const status = failing ? errorStatus(st.error) : undefined;
    const refusals = failing && status !== undefined && BACKOFF_STATUSES.has(status)
      ? st.errorUpdateCount - (errorsAtLastSuccess.get(query) ?? 0)
      : 0;
    return nextPollDelay(baseMs, { status, refusals, guest: isGuestMode(), authRequired });
  };
}

/** React Query `retry`: never retry a refusal (asking again at once is what overloads the server). */
export function shellRetry(failureCount: number, error: unknown): boolean {
  const s = errorStatus(error);
  if (s !== undefined && BACKOFF_STATUSES.has(s)) return false;
  return failureCount < 1;
}
