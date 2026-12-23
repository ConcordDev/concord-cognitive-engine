'use client';

import { useState, useEffect } from 'react';
import { COOKIE_CONSENT_KEY as CONSENT_KEY, advanceFirstRun } from '@/lib/first-run';
import { Z_INDEX } from '@/lib/ui/z-index';

export function CookieConsent() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    try {
      const consent = localStorage.getItem(CONSENT_KEY);
      if (!consent) setVisible(true);
    } catch {
      // SSR or localStorage unavailable
    }
  }, []);

  const accept = () => {
    try { localStorage.setItem(CONSENT_KEY, 'accepted'); } catch {}
    setVisible(false);
    // The cookie notice sequences AHEAD of onboarding — tell the welcome wizard
    // it may open now (it waited for this answer instead of stacking on top).
    advanceFirstRun();
  };

  const reject = () => {
    try { localStorage.setItem(CONSENT_KEY, 'rejected'); } catch {}
    setVisible(false);
    advanceFirstRun();
  };

  if (!visible) return null;

  // Compact bottom-LEFT card (was a full-width centered z-200 bar that collided
  // with the bottom-right coachmark/First-Win cluster + sat above onboarding
  // modals). Lower z so modals layer above it. Shares this corner with
  // SystemStatus's "always-visible" pill — this is the higher-precedence side
  // of that pair (SystemStatus steps up out of the way via
  // `useCookieConsentVisible()` for as long as this is showing; see
  // lib/ui/z-index.ts for the documented scale).
  return (
    <div
      style={{ zIndex: Z_INDEX.ACTION_REQUIRED }}
      className="shell-dark fixed inset-x-3 bottom-[calc(4rem+env(safe-area-inset-bottom,0px))] sm:inset-x-auto sm:left-4 sm:bottom-20 sm:w-[22rem] lg:left-24"
    >
      {/* Phones: one slim row docked just above the bottom nav. From sm up it is
          the corner card, with its title. */}
      <div className="flex items-center gap-3 rounded-2xl border border-white/15 bg-[#11141cf5] px-3 py-2 shadow-2xl backdrop-blur-lg sm:flex-col sm:items-stretch sm:p-4">
        <div className="min-w-0 flex-1">
          <p className="hidden text-sm font-medium text-white/80 sm:block">Cookie Notice</p>
          <p className="text-xs leading-snug text-white/70 sm:mt-1">
            <span className="sm:hidden">Sign-in cookies only. No tracking. </span>
            <span className="hidden sm:inline">Only essential cookies, for signing in. No tracking, and we don&apos;t sell your data. </span>
            <a href="/legal/privacy" className="whitespace-nowrap text-[#ffebcf] underline hover:text-[#fff5e8]">
              Privacy Policy
            </a>
          </p>
        </div>
        <div className="flex shrink-0 gap-2 sm:justify-end">
          <button
            onClick={reject}
            className="min-h-11 rounded-xl border border-white/20 px-3 text-xs text-[#eeeef2] hover:bg-white/5 sm:min-h-9"
          >
            Reject
          </button>
          <button
            onClick={accept}
            className="min-h-11 rounded-xl bg-[#ffebcf] px-3 text-xs font-medium text-[#21170e] hover:bg-[#fff5e8] sm:min-h-9 sm:px-4"
          >
            Accept
          </button>
        </div>
      </div>
    </div>
  );
}
