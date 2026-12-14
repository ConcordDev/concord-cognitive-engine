'use client';

import { useEffect, useState } from 'react';

// First-run overlay coordinator.
//
// Four surfaces used to fire on the first frame at once — the SplashScreen, the
// CookieConsent notice, the OnboardingWizard ("Welcome to Concord"), and the
// FirstWin pill — burying the actual app (and the 3D world) under a stack of
// modals. This module is the lightweight glue that lets them SEQUENCE instead
// of pile up, reusing the localStorage flags each one already owns. No new
// store, no rewrite: a surface reads these helpers to decide whether it's its
// turn, and calls advanceFirstRun() when it's dismissed so the next surface
// re-evaluates (localStorage writes don't notify other components on their own).

export const FIRST_RUN_ADVANCE = 'concord:first-run-advance';

export const COOKIE_CONSENT_KEY = 'concord_cookie_consent';
export const ONBOARDING_DONE_KEY = 'concord-onboarding-completed';
export const FIRST_WIN_DISMISSED_KEY = 'concord_first_win_dismissed';

/** Notify all first-run surfaces that a step was just completed/dismissed. */
export function advanceFirstRun(): void {
  try {
    window.dispatchEvent(new Event(FIRST_RUN_ADVANCE));
  } catch {
    /* SSR / no window */
  }
}

/**
 * Has the user answered the cookie notice yet? Defaults to TRUE when storage is
 * unreadable (SSR/private mode) so we never wedge onboarding behind a notice we
 * can't render — fail open toward letting the app proceed.
 */
export function cookieAnswered(): boolean {
  try {
    return Boolean(localStorage.getItem(COOKIE_CONSENT_KEY));
  } catch {
    return true;
  }
}

/** Local (fast-path) flag that onboarding was completed on this device. */
export function onboardingDoneLocally(): boolean {
  try {
    return Boolean(localStorage.getItem(ONBOARDING_DONE_KEY));
  } catch {
    return false;
  }
}

/**
 * The day-one rule: on a visitor's first day only the cookie notice may ask
 * them anything. The first call records when this device first saw them;
 * later asks (training-data consent, the install banner) wait a day. Fails
 * open (true) when storage is unreadable, so a question is never lost.
 */
export const FIRST_SEEN_KEY = 'concord_first_seen_at';
export const FIRST_DAY_MS = 24 * 60 * 60 * 1000;

export function pastFirstDay(now: number = Date.now()): boolean {
  try {
    const raw = localStorage.getItem(FIRST_SEEN_KEY);
    const seen = raw === null ? NaN : Number(raw);
    if (!Number.isFinite(seen)) {
      localStorage.setItem(FIRST_SEEN_KEY, String(now));
      return false;
    }
    return now - seen >= FIRST_DAY_MS;
  } catch {
    return true;
  }
}

/**
 * Reactive: is the CookieConsent notice currently occupying the bottom-left
 * corner? CookieConsent's own visibility is exactly `!cookieAnswered()` (see
 * its `useEffect`), and it calls `advanceFirstRun()` the moment the user
 * answers — so a passive bottom-left overlay (e.g. SystemStatus) can use this
 * hook to know when to step out of the way instead of being fully covered by
 * the higher-precedence consent banner. No coupling to CookieConsent's
 * internal component state needed; both derive from the same localStorage key.
 */
export function useCookieConsentVisible(): boolean {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    setVisible(!cookieAnswered());
    const onAdvance = () => setVisible(!cookieAnswered());
    window.addEventListener(FIRST_RUN_ADVANCE, onAdvance);
    return () => window.removeEventListener(FIRST_RUN_ADVANCE, onAdvance);
  }, []);

  return visible;
}
