'use client';

import { useEffect, useState } from 'react';
import { GuestProvider } from '@/lib/guest';

/**
 * Guest flag for the static public shell.
 *
 * The (public) root layout renders at build time with no headers or
 * cookies, so it cannot know whether the visitor is signed in. The
 * shell therefore starts as a guest — the safe read-only posture,
 * and the one the shared-cache copy is built for — and flips to
 * signed-in after mount if the session probe confirms an account.
 * The probe mirrors Providers' own /api/auth/me check; it only
 * decides this flag, never any authorization.
 */
export function PublicGuestProvider({ children }: { children: React.ReactNode }) {
  const [guest, setGuest] = useState(true);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/auth/me', { credentials: 'same-origin' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        if (data.user || data.ok) setGuest(false);
      })
      .catch(() => {
        // Signed out or unreachable: stay a guest.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return <GuestProvider value={guest}>{children}</GuestProvider>;
}
