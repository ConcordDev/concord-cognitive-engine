'use client';

/**
 * /lenses/hr — The Punch Clock.
 *
 * The lens is one app (components/hr/HrApp): a steel rail of five rooms
 * (Rack, Clock, Pay Window, Hiring Board, Back Office) under the platform's
 * shared left bar and top bar only. A worker who opens an invite link
 * (?invite=) or whose login is already linked to a record gets their own
 * phone view instead (Punch, Time off, Pay stubs, Me). Every view reads and
 * writes through registered hr.* macros; pay runs only calculate.
 */

import { useEffect, useState } from 'react';
import { LensShell } from '@/components/lens/LensShell';
import { useLensNav } from '@/hooks/useLensNav';
import { lensRun } from '@/lib/api/client';
import { HrApp } from '@/components/hr/HrApp';
import { HrWorkerHome } from '@/components/hr/HrWorkerHome';

type Mode = 'checking' | 'worker' | 'owner';

export default function HRLensPage() {
  useLensNav('hr');
  const [mode, setMode] = useState<Mode>('checking');
  const [inviteError, setInviteError] = useState<string | null>(null);

  // A worker opens an invite link (?invite=token), or returns to a page that is
  // already linked to their record. Anyone else gets the owner's app.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const token = new URLSearchParams(window.location.search).get('invite');
        if (token) {
          const c = await lensRun('hr', 'worker-claim-invite', { token });
          const res = c.data?.result;
          if (c.data?.ok === false || res?.ok === false) {
            if (!cancelled) setInviteError(res?.message || res?.error || c.data?.error || 'This invite link did not work.');
          } else {
            window.history.replaceState(null, '', window.location.pathname);
          }
        }
        // Most people here run a crew and hold no job of their own, so "not linked" is
        // an ordinary answer, not something to pop up about.
        const me = await lensRun({ domain: 'hr', action: 'me-summary', input: {}, inlineError: true });
        if (!cancelled) setMode(me.data?.ok && me.data?.result?.profile ? 'worker' : 'owner');
      } catch {
        if (!cancelled) setMode('owner');
      }
    })();
    return () => { cancelled = true; };
  }, []);

  return (
    <LensShell lensId="hr" asMain={false} className="h-full">
      {inviteError && <div role="alert" className="m-4 rounded border border-black/40 bg-white px-3 py-2 text-sm text-black">{inviteError}</div>}
      {mode === 'checking' && <div className="p-8 text-center text-sm text-zinc-400" role="status">Loading…</div>}
      {mode === 'worker' && <HrWorkerHome />}
      {mode === 'owner' && <HrApp />}
    </LensShell>
  );
}
