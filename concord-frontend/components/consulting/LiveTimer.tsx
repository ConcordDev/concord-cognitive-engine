'use client';

/**
 * LiveTimer — a start/stop billable timer that logs elapsed time as a
 * time entry on stop. Wires consulting.timer-start / timer-status /
 * timer-stop / timer-cancel.
 */

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Play, Square, X, Timer as TimerIcon, Loader2 } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { act } from './act';

interface RunningTimer { engagementId: string; engagementName: string; note: string; startedAt: number }
interface EngagementOption { id: string; name: string }

function fmt(elapsedHours: number): string {
  const totalSec = Math.max(0, Math.round(elapsedHours * 3600));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function LiveTimer({ engagements, onLogged }: { engagements: EngagementOption[]; onLogged: () => void }) {
  const [engId, setEngId] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const [asking, setAsking] = useState<{ elapsedHours: number } | null>(null);
  const [confirmHours, setConfirmHours] = useState('');
  const [logged, setLogged] = useState<{ hours: number; note: string; engagementName: string } | null>(null);

  const { data: timer = null, isLoading, isError, error: loadError, refetch } = useQuery({
    queryKey: ['consulting', 'timer'],
    queryFn: async () => {
    const r = await lensRun('consulting', 'timer-status', {});
      if (!r.data?.ok) throw new Error(r.data?.message || r.data?.error || 'Could not load timer');
    const res = r.data?.result as { running?: boolean; timer?: RunningTimer } | null;
      return res?.running && res.timer ? res.timer : null;
    },
  });

  // 1s display tick while a timer is running.
  useEffect(() => {
    if (!timer) return undefined;
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, [timer]);

  async function start() {
    setError('');
    if (!engId) { setError('Pick an engagement'); return; }
    const r = await lensRun('consulting', 'timer-start', { engagementId: engId, note: note.trim() });
    if (!r.data?.ok) { setError(r.data?.message || r.data?.error || 'Could not start timer'); return; }
    setNote('');
    setNow(Date.now());
    await refetch();
  }
  async function stop(hours?: number) {
    setError('');
    const engagementName = timer?.engagementName || '';
    const r = await lensRun('consulting', 'timer-stop', hours == null ? {} : { confirmHours: hours });
    const body = r.data as { ok?: boolean; error?: string; message?: string; elapsedHours?: number; result?: { entry?: { hours: number; note: string } } } | undefined;
    if (body?.ok) {
      const entry = body.result?.entry;
      if (entry) setLogged({ hours: entry.hours, note: entry.note, engagementName });
      setAsking(null); setConfirmHours('');
      onLogged();
    } else if (body?.error === 'timer_needs_confirm') {
      setAsking({ elapsedHours: body.elapsedHours ?? 0 });
      setConfirmHours(String(Math.min(body.elapsedHours ?? 0, 8)));
    } else {
      setError(body?.message || body?.error || 'Could not log the time');
    }
    await refetch();
  }
  async function cancel() {
    if (!(await act('timer-cancel', {}))) return;
    await refetch();
  }

  if (isLoading) return <div className="flex justify-center py-6 text-zinc-400" role="status" aria-busy="true"><Loader2 className="w-4 h-4 animate-spin" /></div>;
  if (isError) return <div role="alert" className="text-sm text-rose-300">{loadError instanceof Error ? loadError.message : 'Could not load timer'}</div>;

  const rawHours = timer ? (now - timer.startedAt) / 3600000 : 0;
  const capped = rawHours > 12;
  const elapsedHours = capped ? 12 : rawHours;

  return (
    <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-4">
      <div className="flex items-center gap-2 mb-3">
        <TimerIcon className="w-4 h-4 text-indigo-400" />
        <h2 className="text-sm font-bold text-zinc-100">Live Timer</h2>
      </div>

      {timer ? (
        <div className="text-center">
          <p className="text-[11px] text-zinc-400 mb-1">{timer.engagementName}{timer.note ? ` — ${timer.note}` : ''}</p>
          <p className="text-4xl font-mono font-bold text-emerald-400 tabular-nums mb-3">{fmt(elapsedHours)}</p>
          {capped && (
            <p className="text-[11px] text-amber-300 mb-3">Counting stopped at 12 hours. Stop and log those 12 hours, or discard the timer.</p>
          )}
          {asking && (
            <div role="alertdialog" aria-label="Still working?" className="mb-3 rounded border border-amber-500/40 bg-amber-500/10 p-3 text-left">
              <p className="text-xs font-semibold text-amber-200">Still working?</p>
              <p className="mt-1 text-[11px] text-zinc-300">This timer has run {asking.elapsedHours} hours. How many hours did you really work? Only that much is logged.</p>
              <div className="mt-2 flex items-center gap-2">
                <input aria-label="Hours worked" type="number" min="0.01" max={asking.elapsedHours} step="0.25" value={confirmHours}
                  onChange={e => setConfirmHours(e.target.value)}
                  className="min-h-11 w-24 rounded border border-zinc-700 bg-zinc-950 px-2 text-xs text-zinc-100" />
                <button onClick={() => stop(Number(confirmHours))}
                  className="min-h-11 rounded bg-emerald-700 px-3 text-xs font-semibold text-white">Log these hours</button>
              </div>
            </div>
          )}
          <div className="flex justify-center gap-2">
            <button onClick={() => stop()}
              className="px-4 py-2 text-sm rounded bg-emerald-700 hover:bg-emerald-600 text-white font-semibold inline-flex items-center gap-1.5">
              <Square className="w-4 h-4" />Stop &amp; Log
            </button>
            <button onClick={cancel}
              className="px-3 py-2 text-sm rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 inline-flex items-center gap-1.5">
              <X className="w-4 h-4" />Discard
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          <select aria-label="Engagement" value={engId} onChange={e => setEngId(e.target.value)}
            className="min-h-11 w-full bg-zinc-950 border border-zinc-800 rounded px-2 py-1.5 text-xs text-zinc-200">
            <option value="">Select engagement…</option>
            {engagements.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
          <input value={note} onChange={e => setNote(e.target.value)} placeholder="What are you working on?"
            className="w-full bg-zinc-950 border border-zinc-800 rounded px-2 py-1.5 text-xs text-zinc-200" />
          <button onClick={start} disabled={!engId}
            className="w-full px-3 py-2 text-sm rounded bg-indigo-600 hover:bg-indigo-500 text-white font-semibold disabled:opacity-40 inline-flex items-center justify-center gap-1.5">
            <Play className="w-4 h-4" />Start Timer
          </button>
        </div>
      )}
      {logged && (
        <p role="status" className="mt-3 rounded bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200" data-testid="timer-logged">
          Logged {logged.hours} h to {logged.engagementName}{logged.note ? ` — ${logged.note}` : ''}. It is in the engagement's time entries.
        </p>
      )}
      {error && <p className="text-[11px] text-rose-400 mt-2">{error}</p>}
    </div>
  );
}
