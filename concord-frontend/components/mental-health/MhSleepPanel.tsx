'use client';

/**
 * MhSleepPanel — nightly sleep log. Date defaults to last night, bedtime and
 * wake time are pickers (hours are worked out from them), and every entry can
 * be edited or deleted.
 */

import { useCallback, useEffect, useState } from 'react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';
import { Loader2, Moon, Pencil, Plus, Trash2 } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { ErrorState } from '@/components/ui';

interface SleepEntry { id: string; hoursSlept: number; quality: number | null; bedtime: string | null; wakeTime: string | null; date: string }

const isoDay = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const blank = () => ({ date: isoDay(-1), bedtime: '23:00', wakeTime: '07:00', hoursSlept: '', quality: '3' });

export function MhSleepPanel({ onChange }: { onChange: () => void }) {
  const [series, setSeries] = useState<SleepEntry[]>([]);
  const [avgHours, setAvgHours] = useState<number | null>(null);
  const [avgQuality, setAvgQuality] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [form, setForm] = useState(blank());
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    const r = await lensRun('mental-health', 'sleep-history', { days: 30 });
    if (r.data?.ok === false) {
      setLoadError(r.data?.error || 'Could not load your sleep history.');
      setLoading(false);
      return;
    }
    setLoadError(null);
    setSeries(r.data?.result?.series || []);
    setAvgHours(r.data?.result?.avgHours ?? null);
    setAvgQuality(r.data?.result?.avgQuality ?? null);
    setLoading(false);
    onChange();
  }, [onChange]);

  useEffect(() => { void refresh(); }, [refresh]);

  const save = async () => {
    const payload = {
      date: form.date, quality: Number(form.quality) || 3,
      bedtime: form.bedtime, wakeTime: form.wakeTime,
      hoursSlept: Number(form.hoursSlept) > 0 ? Number(form.hoursSlept) : 0,
    };
    const r = editingId
      ? await lensRun('mental-health', 'sleep-update', { id: editingId, ...payload })
      : await lensRun('mental-health', 'sleep-log', payload);
    if (r.data?.ok === false) { setError(r.data?.error || 'Could not save that night.'); return; }
    setForm(blank());
    setEditingId(null);
    setError(null);
    await refresh();
  };

  const startEdit = (e: SleepEntry) => {
    setEditingId(e.id);
    setConfirmId(null);
    setForm({ date: e.date, bedtime: e.bedtime || '', wakeTime: e.wakeTime || '', hoursSlept: String(e.hoursSlept), quality: String(e.quality ?? 3) });
  };

  const remove = async (id: string) => {
    const r = await lensRun('mental-health', 'sleep-delete', { id });
    setConfirmId(null);
    if (r.data?.ok === false) { setError(r.data?.error || 'Could not delete that night.'); return; }
    if (editingId === id) { setEditingId(null); setForm(blank()); }
    await refresh();
  };

  if (loading && series.length === 0 && !loadError) {
    return <div className="flex items-center justify-center py-10 text-zinc-400"><Loader2 className="w-5 h-5 animate-spin" /></div>;
  }

  if (loadError) {
    return <div className="p-4"><ErrorState message={loadError} onRetry={refresh} /></div>;
  }

  const chartData = series.slice(-14).map((x) => ({ date: x.date.slice(5), hours: x.hoursSlept }));
  const fieldCls = 'bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-2 text-sm text-zinc-100 min-h-[40px]';

  return (
    <div className="space-y-3">
      {error && <div role="alert" className="text-xs text-rose-400 bg-rose-950/40 border border-rose-900/50 rounded-lg px-3 py-2">{error}</div>}

      {(avgHours != null) && (
        <div className="grid grid-cols-2 gap-2">
          <div className="bg-zinc-900/70 border border-zinc-800 rounded-xl p-3 text-center">
            <p className="text-2xl font-bold text-sky-300">{avgHours}h</p>
            <p className="text-[10px] text-zinc-400 uppercase">Average sleep</p>
          </div>
          <div className="bg-zinc-900/70 border border-zinc-800 rounded-xl p-3 text-center">
            <p className="text-2xl font-bold text-zinc-100">{avgQuality}/5</p>
            <p className="text-[10px] text-zinc-400 uppercase">Average quality</p>
          </div>
        </div>
      )}

      <div className="space-y-2 bg-zinc-900/70 border border-zinc-800 rounded-xl p-3">
        <h3 className="text-xs font-semibold text-zinc-300">{editingId ? 'Edit this night' : 'Log a night'}</h3>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <label className="text-[11px] text-zinc-400 flex flex-col gap-1">Night of
            <input aria-label="Night of" type="date" max={isoDay(0)} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} className={fieldCls} />
          </label>
          <label className="text-[11px] text-zinc-400 flex flex-col gap-1">Bedtime
            <input aria-label="Bedtime" type="time" value={form.bedtime} onChange={(e) => setForm({ ...form, bedtime: e.target.value, hoursSlept: '' })} className={fieldCls} />
          </label>
          <label className="text-[11px] text-zinc-400 flex flex-col gap-1">Woke up
            <input aria-label="Wake time" type="time" value={form.wakeTime} onChange={(e) => setForm({ ...form, wakeTime: e.target.value, hoursSlept: '' })} className={fieldCls} />
          </label>
          <label className="text-[11px] text-zinc-400 flex flex-col gap-1">How did it feel
            <select aria-label="Sleep quality" value={form.quality} onChange={(e) => setForm({ ...form, quality: e.target.value })} className={fieldCls}>
              {[[1, 'Awful'], [2, 'Poor'], [3, 'Okay'], [4, 'Good'], [5, 'Great']].map(([q, l]) => <option key={q} value={q}>{q} — {l}</option>)}
            </select>
          </label>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={save}
            className="flex items-center justify-center gap-1 bg-sky-600 hover:bg-sky-500 text-white text-sm font-medium rounded-lg px-4 min-h-[40px]">
            <Plus className="w-3.5 h-3.5" /> {editingId ? 'Save changes' : 'Log sleep'}
          </button>
          {editingId && (
            <button type="button" onClick={() => { setEditingId(null); setForm(blank()); }}
              className="text-sm text-zinc-300 border border-zinc-700 rounded-lg px-4 min-h-[40px]">Cancel</button>
          )}
        </div>
      </div>

      <div className="bg-zinc-900/70 border border-zinc-800 rounded-xl p-3">
        <h3 className="flex items-center gap-1 text-xs font-semibold text-zinc-300 mb-2">
          <Moon className="w-3.5 h-3.5 text-sky-400" /> Sleep history
        </h3>
        {chartData.length > 0 ? (
          <ResponsiveContainer width="100%" height={150}>
            <BarChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#27272a" />
              <XAxis dataKey="date" tick={{ fontSize: 9, fill: '#71717a' }} />
              <YAxis tick={{ fontSize: 9, fill: '#71717a' }} width={24} />
              <Tooltip contentStyle={{ background: '#18181b', border: '1px solid #3f3f46', borderRadius: 8, fontSize: 11 }} />
              <Bar dataKey="hours" fill="#38bdf8" radius={[2, 2, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        ) : (
          <p className="text-[11px] text-zinc-400 italic py-8 text-center">Log your sleep to see the pattern.</p>
        )}
      </div>

      {series.length > 0 && (
        <ul aria-label="Logged nights" className="space-y-1.5">
          {[...series].reverse().map((e) => (
            <li key={e.id} className="flex items-center gap-2 bg-zinc-900/70 border border-zinc-800 rounded-lg px-3 py-2 text-sm text-zinc-200">
              <span className="flex-1">
                {e.date} · {e.hoursSlept}h · {e.quality == null ? 'not rated' : `${e.quality}/5`}
                {e.bedtime && e.wakeTime ? <span className="text-zinc-400"> · {e.bedtime}–{e.wakeTime}</span> : null}
              </span>
              {confirmId === e.id ? (
                <>
                  <button type="button" onClick={() => remove(e.id)} className="text-xs text-rose-300 border border-rose-800 rounded px-2 min-h-[36px]">Delete this night</button>
                  <button type="button" onClick={() => setConfirmId(null)} className="text-xs text-zinc-300 px-2 min-h-[36px]">Keep</button>
                </>
              ) : (
                <>
                  <button type="button" aria-label={`Edit ${e.date}`} onClick={() => startEdit(e)} className="p-2 text-zinc-300 hover:text-white min-h-[36px] min-w-[36px]"><Pencil className="w-4 h-4" /></button>
                  <button type="button" aria-label={`Delete ${e.date}`} onClick={() => setConfirmId(e.id)} className="p-2 text-zinc-400 hover:text-rose-300 min-h-[36px] min-w-[36px]"><Trash2 className="w-4 h-4" /></button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
