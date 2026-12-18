'use client';

/**
 * People who are not in your followers and wrote to you first. You see who,
 * not what they wrote, until you accept.
 */

import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api/client';

interface RequestRow { id: string; fromUserId: string; fromName?: string | null; fromHandle?: string | null }

export function MessageRequests({ onChanged }: { onChanged?: () => void }) {
  const [rows, setRows] = useState<RequestRow[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await api.get('/api/social/dm/requests');
      const list = (r.data?.requests ?? []) as RequestRow[];
      const seen = new Set<string>();
      setRows(list.filter((x) => (seen.has(x.fromUserId) ? false : (seen.add(x.fromUserId), true))));
    } catch { setRows([]); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function answer(row: RequestRow, accept: boolean) {
    setBusy(row.fromUserId);
    try {
      await api.post(`/api/social/dm/requests/${accept ? 'accept' : 'decline'}`, { fromUserId: row.fromUserId }, { inlineError: true });
      await load();
      onChanged?.();
    } catch { /* the row stays; try again */ } finally { setBusy(null); }
  }

  if (rows.length === 0) return null;
  return (
    <section aria-label="Message requests" className="mb-4 rounded-lg border border-white/10 p-3 not-prose" data-testid="message-requests">
      <h2 className="text-sm font-semibold text-white">Message requests</h2>
      <p className="text-xs text-gray-400">People you don't follow back wrote to you. You can read what they sent once you accept.</p>
      <ul className="mt-2 divide-y divide-white/5">
        {rows.map((r) => {
          const name = r.fromName || 'Someone';
          return (
            <li key={r.fromUserId} className="flex items-center gap-2 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate text-gray-100">{name}{r.fromHandle ? <span className="text-gray-400"> @{r.fromHandle}</span> : null}</span>
              <button type="button" disabled={busy === r.fromUserId} onClick={() => answer(r, true)} className="rounded-md bg-violet-600 px-2 py-1 text-xs text-white disabled:opacity-50">Accept</button>
              <button type="button" disabled={busy === r.fromUserId} onClick={() => answer(r, false)} className="rounded-md border border-white/10 px-2 py-1 text-xs text-gray-300 hover:text-white disabled:opacity-50">Decline</button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
