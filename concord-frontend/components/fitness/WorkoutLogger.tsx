'use client';

import { useEffect, useMemo, useState } from 'react';
import { Dumbbell, Plus, Trash2, Loader2, Play, Pause, RotateCcw, Check } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { StickyDeleteConfirm } from '@/components/common/StickyDeleteConfirm';
import { cn } from '@/lib/utils';

export interface WorkoutSet {
  reps: number;
  weight: number;
  rir?: number;
  done: boolean;
}

export interface Exercise {
  id: string;
  name: string;
  sets: WorkoutSet[];
}

export interface Workout {
  id: string;
  title: string;
  startedAt: string;
  finishedAt?: string;
  exercises: Exercise[];
  notes?: string;
}

export function WorkoutLogger() {
  const [workouts, setWorkouts] = useState<Workout[]>([]);
  const [active, setActive] = useState<Workout | null>(null);
  const [loading, setLoading] = useState(true);
  const [restTimer, setRestTimer] = useState<number>(0);
  const [restRunning, setRestRunning] = useState(false);
  const [newExerciseName, setNewExerciseName] = useState('');
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => { refresh(); }, []);
  useEffect(() => {
    if (!restRunning) return;
    const i = setInterval(() => setRestTimer(t => Math.max(0, t - 1)), 1000);
    return () => clearInterval(i);
  }, [restRunning]);
  useEffect(() => {
    if (restTimer === 0 && restRunning) {
      setRestRunning(false);
      try { new Audio('data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=').play(); } catch { /* noop */ }
    }
  }, [restTimer, restRunning]);

  async function refresh() {
    setLoading(true);
    try {
      const res = await lensRun({ domain: 'fitness', action: 'workout-list', input: {} });
      setWorkouts((res.data?.result?.workouts || []) as Workout[]);
    } catch (e) { console.error('[Workout] list failed', e); }
    finally { setLoading(false); }
  }

  function startWorkout() {
    const w: Workout = {
      id: `wo_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      title: 'New workout',
      startedAt: new Date().toISOString(),
      exercises: [],
    };
    setActive(w);
  }

  function addExercise() {
    if (!active) return;
    // F5: this used window.prompt — a native dialog, the fleet's
    // dead-control class (inert under keyboard/review, hostile on
    // mobile). The add is an inline field in the session view instead.
    const name = newExerciseName.trim();
    if (!name) return;
    setActive({
      ...active,
      exercises: [...active.exercises, {
        id: `ex_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        name,
        sets: [{ reps: 5, weight: 0, done: false }],
      }],
    });
    setNewExerciseName('');
    setSaveError(null);
  }

  function addSet(exId: string) {
    if (!active) return;
    setActive({
      ...active,
      exercises: active.exercises.map(e => e.id === exId
        ? { ...e, sets: [...e.sets, { ...e.sets[e.sets.length - 1] || { reps: 5, weight: 0 }, done: false }] }
        : e),
    });
  }

  function updateSet(exId: string, idx: number, patch: Partial<WorkoutSet>) {
    if (!active) return;
    setActive({
      ...active,
      exercises: active.exercises.map(e => e.id === exId
        ? { ...e, sets: e.sets.map((s, i) => i === idx ? { ...s, ...patch } : s) }
        : e),
    });
  }

  function deleteSet(exId: string, idx: number) {
    if (!active) return;
    setActive({
      ...active,
      exercises: active.exercises.map(e => e.id === exId
        ? { ...e, sets: e.sets.filter((_, i) => i !== idx) }
        : e),
    });
  }

  function completeSet(exId: string, idx: number) {
    updateSet(exId, idx, { done: true });
    setRestTimer(90);
    setRestRunning(true);
  }

  async function finishWorkout() {
    if (!active) return;
    // F5: Finish used to accept an empty session and persist "0
    // exercises · 0 sets" as a logged workout. Refuse it here, inline —
    // and the store refuses it too (fitness.workout-save), so no caller
    // can write one.
    if (active.exercises.length === 0) {
      setSaveError('Add at least one exercise before finishing — an empty session is not a workout.');
      return;
    }
    const finished = { ...active, finishedAt: new Date().toISOString() };
    try {
      const res = await lensRun({ domain: 'fitness', action: 'workout-save', input: { workout: finished } });
      if (res.data?.ok === false) {
        setSaveError(res.data?.error || 'Save failed — the session is still open.');
        return;
      }
      setSaveError(null);
      setActive(null);
      await refresh();
    } catch (e) {
      console.error('[Workout] save failed', e);
      setSaveError('Save failed — the session is still open.');
    }
  }

  const totalVolume = useMemo(() => {
    if (!active) return 0;
    return active.exercises.reduce((s, ex) => s + ex.sets.filter(set => set.done).reduce((sa, set) => sa + set.weight * set.reps, 0), 0);
  }, [active]);

  if (!active) {
    return (
      <div className="bg-[#0d1117] border border-cyan-500/20 rounded-lg overflow-hidden">
        <header className="px-4 py-2 border-b border-white/10 flex items-center gap-2">
          <Dumbbell className="w-4 h-4 text-cyan-400" />
          <span className="text-xs uppercase font-semibold text-gray-300 tracking-wider">Workouts</span>
          <span className="ml-auto text-[10px] text-gray-400">{workouts.length} logged</span>
          <button onClick={startWorkout} className="ml-2 px-3 py-1.5 text-xs rounded bg-cyan-500 text-black font-bold hover:bg-cyan-400">
            <Play className="w-3 h-3 inline mr-1" /> Start workout
          </button>
        </header>
        {loading ? (
          <div className="flex items-center justify-center py-6 text-xs text-gray-400"><Loader2 className="w-4 h-4 animate-spin mr-2" /> Loading…</div>
        ) : workouts.length === 0 ? (
          <div className="px-3 py-10 text-center text-xs text-gray-400"><Dumbbell className="w-6 h-6 mx-auto mb-2 opacity-30" /> No workouts yet. Hit Start workout to log one.</div>
        ) : (
          <ul className="divide-y divide-white/5 max-h-96 overflow-y-auto">
            {workouts.map(w => (
              <li key={w.id} className="px-3 py-2 hover:bg-white/[0.03] flex items-start justify-between gap-2">
                <div>
                <div className="text-sm text-white font-medium">{w.title}</div>
                <div className="text-[10px] text-gray-400">{new Date(w.startedAt).toLocaleString()} · {w.exercises.length} exercise{w.exercises.length === 1 ? '' : 's'} · {w.exercises.reduce((s, e) => s + e.sets.length, 0)} sets</div>
                </div>
                <StickyDeleteConfirm
                  armLabel={<Trash2 className="w-3.5 h-3.5" />}
                  confirmLabel="Delete this workout?"
                  armAriaLabel="Delete workout"
                  className="text-rose-300"
                  onConfirm={async () => { await lensRun('fitness', 'workout-delete', { id: w.id }); await refresh(); }}
                />
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  return (
    <div className="bg-[#0d1117] border border-cyan-500/20 rounded-lg overflow-hidden">
      <header className="px-4 py-2 border-b border-white/10 flex items-center gap-2">
        <Dumbbell className="w-4 h-4 text-cyan-400" />
        <input id="fitness-title-4" name="title-4"
          value={active.title}
          onChange={e => setActive({ ...active, title: e.target.value })}
          className="flex-1 bg-transparent text-sm font-bold text-white outline-none focus:bg-white/5 px-2 py-0.5 rounded"
        />
        <span className="text-[10px] text-gray-400">Vol: {totalVolume.toLocaleString()}</span>
        <button onClick={() => setActive(null)} className="text-xs text-gray-400 hover:text-white">Cancel</button>
        <button onClick={finishWorkout} className="inline-flex items-center gap-1 px-3 py-1 text-xs rounded bg-green-500 text-black font-bold hover:bg-green-400">
          <Check className="w-3 h-3" /> Finish
        </button>
      </header>
      {restTimer > 0 && (
        <div className="px-4 py-2 bg-cyan-500/10 border-b border-cyan-500/30 flex items-center gap-3">
          <span className="text-2xl font-mono font-bold text-cyan-300 tabular-nums">{Math.floor(restTimer / 60)}:{String(restTimer % 60).padStart(2, '0')}</span>
          <span className="text-xs text-gray-400">Rest</span>
          <button onClick={() => setRestRunning(v => !v)} className="ml-auto p-1 text-gray-400 hover:text-white" title={restRunning ? 'Pause' : 'Resume'}>
            {restRunning ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
          </button>
          <button onClick={() => { setRestTimer(90); setRestRunning(true); }} className="p-1 text-gray-400 hover:text-white" title="Reset to 1:30">
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      <div className="p-4 space-y-3 max-h-[600px] overflow-y-auto">
        {active.exercises.length === 0 ? (
          <div className="text-center py-6 text-xs text-gray-400">No exercises yet. Add the first one below.</div>
        ) : (
          active.exercises.map(ex => (
            <div key={ex.id} className="bg-white/[0.02] border border-white/10 rounded">
              <div className="px-3 py-2 border-b border-white/5 flex items-center gap-2">
                <span className="text-sm text-white font-medium">{ex.name}</span>
                <span className="ml-auto text-[10px] text-gray-400">{ex.sets.filter(s => s.done).length}/{ex.sets.length} sets</span>
              </div>
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-[10px] uppercase tracking-wider text-gray-400">
                    <th className="w-8 px-2 py-1">#</th>
                    <th className="px-2 py-1 text-left">Reps</th>
                    <th className="px-2 py-1 text-left">Weight</th>
                    <th className="px-2 py-1 text-left">RIR</th>
                    <th className="w-20 px-2 py-1"></th>
                  </tr>
                </thead>
                <tbody>
                  {ex.sets.map((s, i) => (
                    <tr key={i} className={cn('border-t border-white/5', s.done && 'bg-green-500/[0.05]')}>
                      <td className="px-2 py-1 text-gray-400">{i + 1}</td>
                      <td className="px-2 py-1">
                        <input id="fitness-reps-5" name="reps-5" type="number" value={s.reps} onChange={e => updateSet(ex.id, i, { reps: Number(e.target.value) || 0 })} className="w-12 px-1 bg-lattice-deep border border-white/10 rounded text-white tabular-nums" />
                      </td>
                      <td className="px-2 py-1">
                        <input id="fitness-weight-3" name="weight-3" type="number" step={0.5} value={s.weight} onChange={e => updateSet(ex.id, i, { weight: Number(e.target.value) || 0 })} className="w-16 px-1 bg-lattice-deep border border-white/10 rounded text-white tabular-nums" />
                      </td>
                      <td className="px-2 py-1">
                        <input id="fitness-field-27" name="field-27" aria-label="—" type="number" value={s.rir ?? ''} placeholder="—" onChange={e => updateSet(ex.id, i, { rir: e.target.value ? Number(e.target.value) : undefined })} className="w-10 px-1 bg-lattice-deep border border-white/10 rounded text-white tabular-nums" />
                      </td>
                      <td className="px-2 py-1 text-right">
                        {!s.done ? (
                          <button onClick={() => completeSet(ex.id, i)} className="px-2 py-0.5 text-[10px] rounded bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 hover:bg-cyan-500/30">
                            ✓ Done
                          </button>
                        ) : (
                          <button onClick={() => updateSet(ex.id, i, { done: false })} className="px-2 py-0.5 text-[10px] text-gray-400 hover:text-white">Undo</button>
                        )}
                        <button onClick={() => deleteSet(ex.id, i)} className="ml-1 p-1 text-gray-400 hover:text-red-400" title="Remove">
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="px-3 py-1.5 border-t border-white/5">
                <button onClick={() => addSet(ex.id)} className="text-[10px] text-cyan-300 hover:text-cyan-100">+ add set</button>
              </div>
            </div>
          ))
        )}
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={newExerciseName}
            onChange={e => setNewExerciseName(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addExercise(); } }}
            placeholder="Exercise name (e.g. Bench Press)"
            aria-label="Exercise name"
            className="flex-1 px-3 py-2 rounded border border-white/10 bg-lattice-deep text-xs text-white placeholder-gray-500 focus:outline-none focus:border-cyan-500/50"
          />
          <button onClick={addExercise} disabled={!newExerciseName.trim()} className="px-3 py-2 rounded border border-dashed border-white/10 text-xs text-gray-300 hover:text-white hover:border-white/30 inline-flex items-center justify-center gap-1 disabled:opacity-40">
            <Plus className="w-3.5 h-3.5" /> Add exercise
          </button>
        </div>
        {saveError && (
          <p role="alert" className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded px-3 py-2">{saveError}</p>
        )}
      </div>
    </div>
  );
}

export default WorkoutLogger;
