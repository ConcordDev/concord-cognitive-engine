'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api/client';
import { serverErrorMessage } from '@/lib/errors';

interface FounderStats {
  basis: string;
  signups: { today: number; last7Days: number; allTime: number };
  returningUsers: number;
  generatedAt: string;
}

/**
 * /admin/founder — operator-only sign-up and return-visit counts.
 * The server enforces the role on GET /api/admin/founder-stats; this
 * page only renders what it returns, including the counting basis.
 */
export default function FounderStatsPage() {
  const [stats, setStats] = useState<FounderStats | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    api.get('/api/admin/founder-stats')
      .then((res) => {
        if (cancelled) return;
        if (res.data?.ok) setStats(res.data.stats);
        else setError(res.data?.error || 'Stats unavailable.');
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(serverErrorMessage(err, 'Stats unavailable.'));
      });
    return () => { cancelled = true; };
  }, []);

  return (
    <main className="mx-auto w-full max-w-3xl px-5 py-10">
      <h1 className="text-3xl font-semibold">Founder counter</h1>
      {error && <p role="alert" className="mt-6 text-base">{error}</p>}
      {!error && !stats && <p className="mt-6 text-base opacity-80">Loading…</p>}
      {stats && (
        <>
          <dl className="mt-8 grid grid-cols-2 gap-4 sm:grid-cols-4">
            {[
              ['Sign-ups today', stats.signups.today],
              ['Sign-ups, last 7 days', stats.signups.last7Days],
              ['Sign-ups, all time', stats.signups.allTime],
              ['Returning users', stats.returningUsers],
            ].map(([label, value]) => (
              <div key={label} className="rounded-lg border border-current/20 p-4">
                <dt className="text-sm opacity-75">{label}</dt>
                <dd className="mt-1 text-3xl font-semibold">{value}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-6 text-sm leading-relaxed opacity-75">
            Basis: {stats.basis}. Returning means recorded activity on a
            later calendar day than sign-up. Session rows are pruned over
            time, so returning is a floor. Generated {stats.generatedAt}.
          </p>
        </>
      )}
    </main>
  );
}
