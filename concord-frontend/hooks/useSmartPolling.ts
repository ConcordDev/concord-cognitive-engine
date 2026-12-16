'use client';

import { useEffect, useRef } from 'react';
import { BACKOFF_STATUSES, MAX_BACKOFF_MS } from '@/lib/shell-poll';
import { isGuestMode } from '@/lib/guest-bridge';

/**
 * useSmartPolling — a background poller that does two things none of this
 * codebase's ~219 raw `setInterval`-based pollers do today:
 *
 *   1. Pauses while the tab is hidden (Page Visibility API) instead of
 *      burning requests nobody can see — a hidden tab polling every 3s wastes
 *      ~1,200 requests/hour for zero user-visible benefit. Fires an immediate
 *      catch-up poll when the tab becomes visible again instead of waiting
 *      out a stale interval, matching the SWR/TanStack "revalidate on focus"
 *      convention.
 *   2. Jitters each interval by a configurable fraction (default ±10%) so
 *      many components that happen to share the same POLL_MS constant (this
 *      codebase has several: 1000/2000/2500/3000/15000/30000 — see CLAUDE.md
 *      "Phase D first-draft constants") don't all fire in exact lockstep.
 *
 * This is a complementary, PROACTIVE lever to the api/client.ts read-backoff
 * fix (which is REACTIVE — it only engages after a 429 has already happened).
 * Reducing needless background traffic in the first place is what actually
 * keeps a shared rate-limit bucket healthy; the backoff is the fallback for
 * when it isn't.
 *
 * 3. Backs off after a refusal (lib/shell-poll.ts, 2026-11-28): a callback may
 *    return (or resolve to) the HTTP status of its request. After a 401/403/429/503
 *    the next poll waits interval × 2^n for n refusals in a row (capped at
 *    MAX_BACKOFF_MS); any other result resets it. With `authRequired`, a guest is
 *    not polled at all (the timer keeps running, so polling resumes on sign-in).
 *    A callback that returns nothing behaves exactly as before.
 *
 * Deliberately non-breaking: existing `setInterval` call sites are
 * unaffected. This is opt-in infrastructure for new/touched pollers — a
 * codebase-wide migration of all 219 sites is a separate, larger effort.
 */
export interface UseSmartPollingOptions {
  /** Poll once immediately on mount, and again on tab-visible after being hidden. Default true. */
  immediate?: boolean;
  /** Jitter as a fraction of intervalMs, e.g. 0.1 = ±10%. Default 0.1. */
  jitter?: number;
  /** Set false to pause polling without unmounting the caller (e.g. gated on auth/feature flag). Default true. */
  enabled?: boolean;
  /** Skip the callback while the session is a guest (it needs a session). Default false. */
  authRequired?: boolean;
}

/** What a poll callback may return: nothing, or the HTTP status of its request. */
export type PollResult = number | void | undefined;

export function useSmartPolling(
  callback: () => PollResult | Promise<PollResult>,
  intervalMs: number,
  options: UseSmartPollingOptions = {}
): void {
  const { immediate = true, jitter = 0.1, enabled = true, authRequired = false } = options;

  // Always call the LATEST callback without re-arming the timer on every
  // caller re-render (the standard "saved callback ref" pattern — otherwise
  // an inline arrow function passed as `callback` would restart the interval
  // on every render).
  const callbackRef = useRef(callback);
  callbackRef.current = callback;

  useEffect(() => {
    if (!enabled || intervalMs <= 0 || typeof document === 'undefined') return;

    let timeoutId: ReturnType<typeof setTimeout>;
    let cancelled = false;
    let refusals = 0;

    const jitteredDelay = () => {
      const spread = intervalMs * jitter;
      const base = Math.max(0, intervalMs + (Math.random() * 2 - 1) * spread);
      return refusals > 0 ? Math.min(base * 2 ** Math.min(refusals, 20), MAX_BACKOFF_MS) : base;
    };

    const scheduleNext = () => {
      if (cancelled) return;
      timeoutId = setTimeout(tick, jitteredDelay());
    };

    // Run the callback if the tab is visible and the session may poll; note a refusal.
    // A synchronous callback stays synchronous (no promise, no extra tick); an async
    // one is awaited so its status can set the next delay and polls never overlap.
    const note = (status: PollResult) => {
      if (typeof status === 'number' && BACKOFF_STATUSES.has(status)) refusals += 1;
      else refusals = 0;
    };
    const poll = (): Promise<void> | void => {
      if (document.visibilityState !== 'visible' || (authRequired && isGuestMode())) return;
      let r: PollResult | Promise<PollResult>;
      try { r = callbackRef.current(); } catch { return; }
      if (r && typeof (r as Promise<PollResult>).then === 'function') {
        return (r as Promise<PollResult>).then(note, () => { /* a rejected poll is the caller's to report */ });
      }
      note(r as PollResult);
    };

    function tick() {
      if (cancelled) return;
      const pending = poll();
      if (pending) void pending.then(scheduleNext);
      else scheduleNext();
    }

    const onVisibilityChange = () => {
      if (immediate && document.visibilityState === 'visible') void poll();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    if (immediate) void poll();
    scheduleNext();

    return () => {
      cancelled = true;
      clearTimeout(timeoutId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [intervalMs, enabled, immediate, jitter, authRequired]);
}
