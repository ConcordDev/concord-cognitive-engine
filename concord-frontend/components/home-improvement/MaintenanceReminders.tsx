'use client';

import { useState, useEffect, useCallback } from 'react';
import { lensRun } from '@/lib/api/client';
import { localDateString } from '@/components/household/household-math';
import { HI_CHANGED_EVENT } from './hi-shared';
import { StickyDeleteConfirm } from '@/components/common/StickyDeleteConfirm';
import {
  CalendarClock, Plus, Trash2, Loader2, CheckCircle2,
  AlertTriangle, Snowflake, Sun, Leaf, Flower2, Pencil,
} from 'lucide-react';

interface Reminder {
  id: string;
  task: string;
  season: 'spring' | 'summer' | 'fall' | 'winter' | 'any';
  intervalDays: number;
  dueDate: string;
  area?: string;
  lastDone: string;
  done: boolean;
  daysUntil: number | null;
  overdue: boolean;
  createdAt: string;
}
interface MaintList {
  reminders: Reminder[];
  count: number;
  overdueCount: number;
  upcomingCount: number;
}
interface SeasonalResult {
  season: string;
  suggestedTasks: string[];
  allSeasons: string[];
}

const DOMAIN = 'home-improvement';
const SEASON_ICON: Record<string, typeof Sun> = {
  spring: Flower2, summer: Sun, fall: Leaf, winter: Snowflake, any: CalendarClock,
};
const SEASON_CLR: Record<string, string> = {
  spring: 'text-pink-400', summer: 'text-[#8A5A00]', fall: 'text-orange-400', winter: 'text-cyan-300', any: 'text-gray-400',
};

/** Older Household house jobs that should be brought into this one list (once; the server skips repeats). */
export interface LegacyHouseJob { name: string; area?: string; dueDate?: string; season?: string; notes?: string }

export function MaintenanceReminders({ importFrom = [] }: { importFrom?: LegacyHouseJob[] } = {}) {
  const [list, setList] = useState<MaintList | null>(null);
  const [seasonal, setSeasonal] = useState<SeasonalResult | null>(null);
  const [seasonView, setSeasonView] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({ task: '', season: 'any', intervalDays: '365', dueDate: '' });

  const loadList = useCallback(async () => {
    const { data } = await lensRun<MaintList>(DOMAIN, 'maintenance-list', { today: localDateString() });
    if (data.ok && data.result) { setList(data.result); window.dispatchEvent(new Event(HI_CHANGED_EVENT)); }
    else setError(data.error || 'Failed to load reminders');
  }, []);

  const loadSeasonal = useCallback(async (season?: string) => {
    const { data } = await lensRun<SeasonalResult>(DOMAIN, 'maintenance-seasonal', season ? { season } : {});
    if (data.ok && data.result) { setSeasonal(data.result); setSeasonView(data.result.season); }
  }, []);

  const importKey = importFrom.map((j) => j.name).join('\u0001');
  useEffect(() => {
    (async () => {
      setLoading(true);
      if (importFrom.length > 0) {
        await lensRun(DOMAIN, 'maintenance-import', { items: importFrom.map((j) => ({ name: j.name, area: j.area, nextDue: j.dueDate, season: j.season, notes: j.notes })) });
      }
      await Promise.all([loadList(), loadSeasonal()]);
      setLoading(false);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [importKey]);

  const add = async (task?: string, season?: string) => {
    const taskName = task ?? form.task;
    if (!taskName.trim()) return;
    setBusy(true); setError(null);
    const { data } = await lensRun(DOMAIN, 'maintenance-add', {
      task: taskName,
      season: season ?? form.season,
      intervalDays: Number(form.intervalDays) || 365,
      dueDate: task ? '' : form.dueDate,
    });
    if (data.ok) { if (!task) setForm({ task: '', season: 'any', intervalDays: '365', dueDate: '' }); await loadList(); }
    else setError(data.error || 'Failed to add reminder');
    setBusy(false);
  };

  const complete = async (id: string) => {
    setBusy(true);
    const { data } = await lensRun(DOMAIN, 'maintenance-complete', { id, today: localDateString() });
    if (data.ok) await loadList();
    setBusy(false);
  };

  const remove = async (id: string) => {
    setBusy(true);
    const { data } = await lensRun(DOMAIN, 'maintenance-delete', { id });
    if (data.ok) await loadList();
    setBusy(false);
  };

  // FIX-home-improvement-011: reminders gain an edit path (maintenance-update).
  const [editingTask, setEditingTask] = useState<string | null>(null);
  const [taskEdit, setTaskEdit] = useState({ task: '', season: 'any', intervalDays: '365', dueDate: '' });
  const saveTask = async (id: string) => {
    if (!taskEdit.task.trim()) return;
    setBusy(true); setError(null);
    const { data } = await lensRun(DOMAIN, 'maintenance-update', {
      id, task: taskEdit.task, season: taskEdit.season,
      intervalDays: Number(taskEdit.intervalDays) || undefined, dueDate: taskEdit.dueDate || undefined,
    });
    if (data.ok) { setEditingTask(null); await loadList(); }
    else setError(data.error || 'Failed to update reminder');
    setBusy(false);
  };

  const reminders = list?.reminders || [];

  return (
    <div className="space-y-3">
      <h3 className="font-semibold flex items-center gap-2 text-sm">
        <CalendarClock className="w-4 h-4 text-[#8A5A00]" /> House jobs
        <span className="text-xs text-gray-400">({list?.count || 0})</span>
      </h3>

      {error && <p className="text-xs text-red-400">{error}</p>}

      {list && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
          <div className="lens-card text-center">
            <p className="text-lg font-bold text-red-400">{list.overdueCount}</p>
            <p className="text-xs text-gray-400">Overdue</p>
          </div>
          <div className="lens-card text-center">
            <p className="text-lg font-bold text-yellow-400">{list.upcomingCount}</p>
            <p className="text-xs text-gray-400">Due within 30d</p>
          </div>
          <div className="lens-card text-center">
            <p className="text-lg font-bold text-neon-cyan">{list.count}</p>
            <p className="text-xs text-gray-400">Total tracked</p>
          </div>
        </div>
      )}

      {/* Seasonal suggestions */}
      {seasonal && (
        <div className="panel p-3 space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-gray-300 flex items-center gap-1">Seasonal upkeep checklist</p>
            <div className="flex gap-1">
              {seasonal.allSeasons.map((s) => {
                const SIcon = SEASON_ICON[s];
                return (
                  <button
                    key={s}
                    onClick={() => loadSeasonal(s)}
                    className={`px-2 py-1 rounded text-xs flex items-center gap-1 ${seasonView === s ? 'bg-[#F6E7C6] text-[#8A5A00]' : 'bg-lattice-surface text-gray-400'}`}
                  >
                    <SIcon className={`w-3 h-3 ${SEASON_CLR[s]}`} />{s}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="space-y-1">
            {seasonal.suggestedTasks.map((t) => {
              // FIX-home-improvement-012: the suggestions are a static list —
              // tracking one never changed the row, so the button looked
              // dead and re-clicking stacked duplicates. A suggestion that
              // is already tracked says so and offers an untrack button,
              // which deletes the matching reminder through the existing
              // remove() path (maintenance-delete + loadList), clearing
              // this state and restoring the track button.
              const trackedReminder = reminders.find((r) => r.task === t);
              return (
                <div key={t} className="flex items-center justify-between text-xs bg-lattice-deep rounded px-2 py-1.5">
                  <span className="text-gray-200">{t}</span>
                  {trackedReminder ? (
                    <span className="flex items-center gap-2">
                      <span className="text-neon-green flex items-center gap-0.5" role="status"><CheckCircle2 className="w-3 h-3" /> tracked</span>
                      <button onClick={() => remove(trackedReminder.id)} disabled={busy} aria-label={`Untrack ${t}`} className="text-gray-400 hover:text-red-400 flex items-center gap-0.5">
                        untrack
                      </button>
                    </span>
                  ) : (
                    <button onClick={() => add(t, seasonal.season)} disabled={busy} className="text-[#8A5A00] hover:text-[#8A5A00] flex items-center gap-0.5">
                      <Plus className="w-3 h-3" /> track
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Custom reminder form */}
      <div className="panel p-3 space-y-2">
        <p className="text-xs font-semibold text-gray-300">Custom reminder</p>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          <input value={form.task} onChange={(e) => setForm((f) => ({ ...f, task: e.target.value }))} placeholder="Task" className="input-lattice text-xs md:col-span-2" />
          <select value={form.season} onChange={(e) => setForm((f) => ({ ...f, season: e.target.value }))} className="input-lattice text-xs">
            {['any', 'spring', 'summer', 'fall', 'winter'].map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
          <input value={form.intervalDays} onChange={(e) => setForm((f) => ({ ...f, intervalDays: e.target.value }))} type="number" placeholder="Interval days" className="input-lattice text-xs" />
          <label className="text-xs text-gray-400 md:col-span-2">Next due
            <input value={form.dueDate} onChange={(e) => setForm((f) => ({ ...f, dueDate: e.target.value }))} type="date" className="input-lattice w-full" />
          </label>
        </div>
        <button onClick={() => add()} disabled={busy || !form.task.trim()} className="btn-neon green w-full text-xs disabled:opacity-50">
          {busy ? 'Saving...' : 'Add Reminder'}
        </button>
        {!form.task.trim() && <span role="note" className="text-xs text-gray-400">Task is required.</span>}
      </div>

      {loading ? (
        <div className="flex items-center gap-2 text-xs text-gray-400"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading reminders...</div>
      ) : reminders.length === 0 ? (
        <p className="text-xs text-gray-400">No house jobs yet. Track a seasonal job above, or add your own.</p>
      ) : (
        <div className="space-y-2">
          {reminders.map((r) => {
            const SIcon = SEASON_ICON[r.season];
            return (
              <div key={r.id} className={`panel p-3 space-y-2 ${r.overdue ? 'border-red-400/40' : ''}`}>
              <div className="flex items-center gap-3">
                <SIcon className={`w-4 h-4 ${SEASON_CLR[r.season]}`} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-white truncate">{r.task}</p>
                  <div className="flex items-center gap-3 text-xs text-gray-400">
                    {r.area && <span>{r.area}</span>}
                    <span>Due {plainDay(r.dueDate)}</span>
                    <span>{everyWords(r.intervalDays)}</span>
                    {r.overdue ? (
                      <span className="flex items-center gap-0.5 text-red-400"><AlertTriangle className="w-3 h-3" />{Math.abs(r.daysUntil ?? 0) === 1 ? '1 day overdue' : `${Math.abs(r.daysUntil ?? 0)} days overdue`}</span>
                    ) : r.daysUntil != null ? (
                      <span className="text-neon-cyan">{r.daysUntil === 0 ? 'today' : r.daysUntil === 1 ? 'in 1 day' : `in ${r.daysUntil} days`}</span>
                    ) : null}
                    {r.lastDone && <span className="text-gray-600">last done {plainDay(r.lastDone)}</span>}
                  </div>
                </div>
                <button onClick={() => complete(r.id)} disabled={busy} className="text-neon-green hover:text-green-300 p-1" title="Mark done & reschedule" aria-label={`Mark ${r.task} done and reschedule`}>
                  <CheckCircle2 className="w-4 h-4" />
                </button>
                <button type="button" aria-label={`Edit reminder ${r.task}`} disabled={busy}
                  onClick={() => {
                    setEditingTask(editingTask === r.id ? null : r.id);
                    setTaskEdit({ task: r.task, season: r.season, intervalDays: String(r.intervalDays), dueDate: r.dueDate || '' });
                  }}
                  className="text-gray-400 hover:text-gray-100 p-1">
                  <Pencil className="w-3.5 h-3.5" />
                </button>
                <StickyDeleteConfirm onConfirm={() => remove(r.id)} armAriaLabel="Delete" confirmAriaLabel="Confirm delete" className="text-gray-400 hover:text-red-400 p-1" armLabel={<Trash2 className="w-3.5 h-3.5" />} disabled={busy} />
              </div>
              {editingTask === r.id && (
                <div className="space-y-2 border-t border-lattice-border pt-2">
                  <input value={taskEdit.task} onChange={(e) => setTaskEdit((f) => ({ ...f, task: e.target.value }))}
                    aria-label="Edit reminder task" placeholder="Task" className="input-lattice w-full" />
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <select value={taskEdit.season} onChange={(e) => setTaskEdit((f) => ({ ...f, season: e.target.value }))}
                      aria-label="Edit reminder season" className="input-lattice">
                      {['spring', 'summer', 'fall', 'winter', 'any'].map((s) => <option key={s} value={s}>{s}</option>)}
                    </select>
                    <input value={taskEdit.intervalDays} onChange={(e) => setTaskEdit((f) => ({ ...f, intervalDays: e.target.value }))}
                      aria-label="Edit reminder interval days" type="number" min={1} className="input-lattice" />
                    <input value={taskEdit.dueDate} onChange={(e) => setTaskEdit((f) => ({ ...f, dueDate: e.target.value }))}
                      aria-label="Edit reminder due date" type="date" className="input-lattice" />
                  </div>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => saveTask(r.id)} disabled={busy || !taskEdit.task.trim()}
                      className="btn-primary px-3 py-1.5 text-xs disabled:opacity-40">Save changes</button>
                    <button type="button" onClick={() => setEditingTask(null)}
                      className="btn-secondary px-3 py-1.5 text-xs">Cancel</button>
                  </div>
                </div>
              )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** "2026-12-25" reads as Dec 25, 2026, on the day it says. */
export function plainDay(day: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(day || ''));
  if (!m) return String(day || '');
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

/** 365 days reads as "every year", 30 as "every 30 days". */
export function everyWords(days: number): string {
  if (days === 365) return 'every year';
  if (days === 7) return 'every week';
  if (days === 1) return 'every day';
  if (days % 365 === 0) return `every ${days / 365} years`;
  return `every ${days} days`;
}
