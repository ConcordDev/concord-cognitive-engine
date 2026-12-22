'use client';

/** SitHistory — every sit you logged, newest first, with a way to remove one. */

import { useCallback, useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { lensRun } from '@/lib/api/client';

interface Sit { id: string; type: string; title: string | null; notes: string | null; durationMin: number; date: string }

export function SitHistory({ refreshKey = 0, onChange }: { refreshKey?: number; onChange?: () => void }) {
  const [sits, setSits] = useState<Sit[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await lensRun('mental-health', 'session-history', {});
    if (r.data?.ok === false) { setError(r.data?.error || 'Could not load your sits.'); return; }
    setError(null);
    setSits((r.data?.result as { sessions?: Sit[] } | undefined)?.sessions || []);
  }, []);
  useEffect(() => { void load(); }, [load, refreshKey]);

  async function remove(id: string) {
    const r = await lensRun('mental-health', 'session-delete', { id });
    setAsking(null);
    if (r.data?.ok === false) { setError(r.data?.error || 'Could not remove that sit.'); return; }
    await load();
    onChange?.();
  }

  return (
    <section aria-label="Past sits" className="space-y-2">
      {error && <p role="alert" className="text-sm text-rose-400">{error}</p>}
      {!sits && !error && <p role="status" className="text-sm opacity-80">Loading your sits…</p>}
      {sits?.length === 0 && <p className="text-sm opacity-80">No sits logged yet. Finish a timed sit and log it, and it shows here.</p>}
      <ul className="space-y-1.5">
        {(sits || []).map((s) => (
          <li key={s.id} className="flex items-start gap-3 rounded-lg border border-current/15 px-3 py-2 text-sm">
            <div className="min-w-0 flex-1">
              <p>{s.title || s.type} · {s.durationMin} min</p>
              <p className="text-xs opacity-80">{s.date}</p>
              {s.notes && <p className="mt-1 whitespace-pre-wrap text-xs opacity-90">{s.notes}</p>}
            </div>
            {asking === s.id ? (
              <span className="flex gap-2 text-xs">
                <button type="button" onClick={() => void remove(s.id)} className="min-h-11 px-2 underline">Remove</button>
                <button type="button" onClick={() => setAsking(null)} className="min-h-11 px-2 underline">Keep</button>
              </span>
            ) : (
              <button type="button" aria-label={`Remove ${s.title || s.type} on ${s.date}`} onClick={() => setAsking(s.id)}
                className="grid min-h-11 min-w-11 place-items-center"><Trash2 className="h-4 w-4" /></button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
