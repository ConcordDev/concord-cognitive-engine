'use client';

/**
 * PgSleepPanel — SweetSpot nap prediction and recent sleep history.
 */

import { useCallback, useEffect, useState } from 'react';
import { Loader2, Moon, Sparkles, Plus } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { ErrorState } from '@/components/ui';

interface SweetSpot {
  ageMonths: number;
  napsLikelyDropped?: boolean;
  wakeWindow: { min: number; typical: number; max: number };
  predictedNap: { earliest: string; ideal: string; latest: string } | null;
  lastWakeAt?: string;
  note?: string;
}
interface SleepEntry { id: string; type: string; durationMin: number; startAt: string; endAt: string }
interface SleepStats { sleepMinToday: number; napsToday: number; longestStretchMin: number; avgDailyMin: number }

function timeOf(iso: string) {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function PgSleepPanel({ childId }: { childId: string }) {
  const [spot, setSpot] = useState<SweetSpot | null>(null);
  const [history, setHistory] = useState<SleepEntry[]>([]);
  const [stats, setStats] = useState<SleepStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [form, setForm] = useState({ type: 'nap', durationMin: '', startAt: '' });
  const [formError, setFormError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    const [s, h, st] = await Promise.all([
      lensRun('parenting', 'sweet-spot', { childId }),
      lensRun('parenting', 'sleep-history', { childId, days: 7 }),
      lensRun('parenting', 'sleep-stats', { childId }),
    ]);
    if (s.data?.ok === false || h.data?.ok === false || st.data?.ok === false) {
      setLoadError(s.data?.error || h.data?.error || st.data?.error || 'Could not load sleep data.');
      setLoading(false);
      return;
    }
    setLoadError(null);
    setSpot((s.data?.result as SweetSpot | null) || null);
    setHistory(h.data?.result?.entries || []);
    setStats((st.data?.result as SleepStats | null) || null);
    setLoading(false);
  }, [childId]);

  useEffect(() => { void refresh(); }, [refresh]);

  const logSleep = async () => {
    const m = Number(form.durationMin);
    if (!(m > 0) || !form.startAt) {
      setFormError('Enter when the sleep started and how long it lasted.');
      return;
    }
    const startMs = new Date(form.startAt).getTime();
    if (!Number.isFinite(startMs)) {
      setFormError('That start time is not a real time.');
      return;
    }
    const endMs = startMs + Math.round(m) * 60000;
    if (endMs > Date.now() + 2 * 60000) {
      setFormError('That sleep has not ended. Start the sleep timer and stop it when the child wakes.');
      return;
    }
    const r = await lensRun('parenting', 'sleep-log', {
      childId,
      type: form.type,
      durationMin: m,
      startAt: new Date(startMs).toISOString(),
    });
    if (r.data?.ok === false) {
      const unfinished = r.data?.reason === 'end_in_future' || r.data?.reason === 'start_in_future';
      setFormError(unfinished
        ? 'That sleep has not ended. Start the sleep timer and stop it when the child wakes.'
        : (r.data?.error || 'Could not save this sleep.'));
      return;
    }
    setFormError(null);
    setForm({ type: 'nap', durationMin: '', startAt: '' });
    await refresh();
  };

  if (loading) {
    return <div className="flex items-center justify-center py-10 text-[#4F5A54]"><Loader2 className="w-5 h-5 animate-spin" /></div>;
  }
  if (loadError) {
    return <div className="p-4"><ErrorState message={loadError} onRetry={refresh} /></div>;
  }

  return (
    <div className="space-y-4">
      {/* SweetSpot */}
      {spot && (
        <div className="bg-gradient-to-br from-indigo-900/50 to-[#FBF6EA] border border-indigo-900/50 rounded-xl p-4">
          <h3 className="flex items-center gap-1 text-[11px] font-semibold text-indigo-300 uppercase tracking-wide mb-2">
            <Sparkles className="w-3.5 h-3.5" /> SweetSpot nap prediction
          </h3>
          {spot.predictedNap ? (
            <>
              <p className="text-2xl font-bold text-[#1C1C1A]">{timeOf(spot.predictedNap.ideal)}</p>
              <p className="text-xs text-[#4F5A54] mt-0.5">
                Ideal nap window {timeOf(spot.predictedNap.earliest)} – {timeOf(spot.predictedNap.latest)}
              </p>
              <p className="text-[10px] text-[#4F5A54] mt-1.5">
                Age-based wake window ≈ {spot.wakeWindow.typical} min · based on last wake at {spot.lastWakeAt ? timeOf(spot.lastWakeAt) : '—'}
              </p>
            </>
          ) : (
            <p className="text-xs text-[#4F5A54]">{spot.note}</p>
          )}
        </div>
      )}

      {/* Stats */}
      {stats && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
          <Stat label="Naps today" value={stats.napsToday} />
          <Stat label="Longest stretch" value={`${Math.floor(stats.longestStretchMin / 60)}h ${stats.longestStretchMin % 60}m`} />
          <Stat label="7d avg / day" value={`${Math.floor(stats.avgDailyMin / 60)}h ${stats.avgDailyMin % 60}m`} />
        </div>
      )}

      {/* Log a sleep that has already ended. The start is required and empty. */}
      <div className="bg-[#FBF6EA] border border-[#A9C9BA] rounded-xl p-3 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}
            className="bg-[#FBF6EA] border border-[#A9C9BA] rounded-lg px-2 py-1.5 text-xs text-[#1C1C1A]">
            <option value="nap">Nap</option>
            <option value="night">Night sleep</option>
          </select>
          <label className="flex items-center gap-1 text-[11px] text-[#4F5A54]">
            Started
            <input type="datetime-local" value={form.startAt}
              onChange={(e) => setForm({ ...form, startAt: e.target.value })}
              className="bg-[#FBF6EA] border border-[#A9C9BA] rounded-lg px-2 py-1.5 text-xs text-[#1C1C1A]" />
          </label>
          <input placeholder="Duration (min)" inputMode="numeric" value={form.durationMin}
            onChange={(e) => setForm({ ...form, durationMin: e.target.value })}
            className="w-28 bg-[#FBF6EA] border border-[#A9C9BA] rounded-lg px-2 py-1.5 text-xs text-[#1C1C1A]" />
          <button type="button" onClick={logSleep}
            className="flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg">
            <Plus className="w-3.5 h-3.5" /> Log
          </button>
        </div>
        {formError && <p className="text-[11px] text-rose-300">{formError}</p>}
      </div>

      {/* History */}
      <section>
        <h3 className="flex items-center gap-1 text-xs font-semibold text-[#1C1C1A] mb-2">
          <Moon className="w-3.5 h-3.5 text-indigo-400" /> Sleep history (7d)
        </h3>
        {history.length === 0 ? (
          <p className="text-[11px] text-[#4F5A54] italic py-6 text-center">No sleep logged yet.</p>
        ) : (
          <ul className="space-y-1">
            {history.map((e) => (
              <li key={e.id} className="flex items-center justify-between bg-[#FBF6EA] border border-[#A9C9BA] rounded-lg px-3 py-2">
                <span className="text-xs text-[#1C1C1A] capitalize">{e.type}</span>
                <span className="text-[11px] text-[#4F5A54]">
                  {Math.floor(e.durationMin / 60)}h {e.durationMin % 60}m · {timeOf(e.startAt)}–{timeOf(e.endAt)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="bg-[#FBF6EA] border border-[#A9C9BA] rounded-xl p-2.5 text-center">
      <p className="text-base font-bold text-[#1C1C1A]">{value}</p>
      <p className="text-[10px] text-[#4F5A54] uppercase tracking-wide">{label}</p>
    </div>
  );
}
