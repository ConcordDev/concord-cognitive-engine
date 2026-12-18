'use client';

/**
 * Cairn — one stone for each day you showed up in the last 30, from the
 * server's own count. It only ever grows or stays; a quiet week takes
 * nothing away and there is no streak to lose.
 */

import { useEffect, useState } from 'react';
import { lensRun } from '@/lib/api/client';

const WIDTHS = [64, 56, 60, 48, 52, 40, 44, 34, 36, 28];

export function Cairn({ refreshKey = 0 }: { refreshKey?: number }) {
  const [days, setDays] = useState<number | null>(null);

  useEffect(() => {
    let live = true;
    void (async () => {
      const r = await lensRun('mental-health', 'wellness-dashboard', {});
      if (!live) return;
      const n = (r.data?.result as { daysShowedUp?: number } | undefined)?.daysShowedUp;
      setDays(r.data?.ok === false || typeof n !== 'number' ? null : n);
    })();
    return () => { live = false; };
  }, [refreshKey]);

  if (days == null) return null;
  const stones = Math.min(days, WIDTHS.length);

  return (
    <div className="flex items-center gap-4" data-testid="cairn">
      <div className="cn-cairn w-20" aria-hidden="true">
        {Array.from({ length: stones }, (_, i) => (
          <span key={i} className="cn-stone" data-top={i === stones - 1} style={{ width: WIDTHS[i] }} />
        ))}
      </div>
      <p className="text-sm" style={{ color: 'var(--cn-muted)' }}>
        {days === 0
          ? 'Nothing here yet. Your first check-in sets the first stone.'
          : <><span className="font-mono" style={{ color: 'var(--cn-text)' }}>{days}</span> {days === 1 ? 'day' : 'days'} you showed up, in the last 30.</>}
      </p>
    </div>
  );
}
