'use client';

/**
 * PractisePlayer — a timed sit. Pick what it is for and how long, begin, and
 * (if you like) a quiet tone bed plays under it. Time is measured from the
 * clock, not counted ticks, so a throttled tab can't shorten or lengthen it.
 *
 * What gets counted: a sit counts only when you log it AND the server says it
 * saved. Ending early logs nothing unless you choose to log what you sat
 * (one minute or more). A course day completes only against a logged sit.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Loader2, Pause, Play, Square } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { useAmbientAudio } from '@/components/meditation/useAmbientAudio';

/** A course day routed into the player (CoursesPanel's Practise action). */
export interface PractisePreset {
  sessionId: string;
  title: string;
  category: string;
  minutes: number;
  courseId: string;
  day: number;
}

interface Track { trackId: string; title: string; durationMinutes: number; goal: string }

type Goal = 'focus' | 'sleep' | 'anxiety' | 'gratitude' | 'breath';
const GOALS: { id: Goal; label: string }[] = [
  { id: 'focus', label: 'Focus' }, { id: 'sleep', label: 'Sleep' }, { id: 'anxiety', label: 'Ease anxiety' },
  { id: 'gratitude', label: 'Gratitude' }, { id: 'breath', label: 'Breath' },
];
const DURATIONS = [3, 5, 10, 15, 20, 30];

type Phase = 'ready' | 'running' | 'paused' | 'ended';

export function PractisePlayer({ preset = null, onPresetExit, onLogged }: {
  preset?: PractisePreset | null;
  onPresetExit?: () => void;
  onLogged?: () => void;
}) {
  const [goal, setGoal] = useState<Goal>('focus');
  const [minutes, setMinutes] = useState(10);
  const [track, setTrack] = useState<Track | null>(null);
  const [phase, setPhase] = useState<Phase>('ready');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [toneOn, setToneOn] = useState(true);
  const [logState, setLogState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const accrued = useRef(0);            // seconds from earlier running stretches
  const startedAt = useRef<number | null>(null);
  const logKey = useRef<string | null>(null);

  const ambient = useAmbientAudio(goal === 'breath' ? 'breathwork' : 'guided');
  const ambientStart = ambient.start;
  const ambientStop = ambient.stop;

  const goalSec = minutes * 60;
  const measured = useCallback(() => accrued.current + (startedAt.current ? Math.floor((Date.now() - startedAt.current) / 1000) : 0), []);

  useEffect(() => {
    let live = true;
    void (async () => {
      const r = await lensRun('meditation', 'pickTrack', { goal, minutes });
      if (live && r.data?.ok !== false && r.data?.result) setTrack(r.data.result as Track);
    })();
    return () => { live = false; };
  }, [goal, minutes]);

  useEffect(() => {
    if (!preset) return;
    setTrack({ trackId: preset.sessionId, title: preset.title, durationMinutes: preset.minutes, goal });
    setMinutes(preset.minutes);
    resetSit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset]);

  useEffect(() => {
    if (phase !== 'running') return;
    const t = window.setInterval(() => {
      const s = measured();
      if (s >= goalSec) { accrued.current = goalSec; startedAt.current = null; setElapsedSec(goalSec); setPhase('ended'); }
      else setElapsedSec(s);
    }, 500);
    return () => window.clearInterval(t);
  }, [phase, goalSec, measured]);

  useEffect(() => {
    if (phase === 'running' && toneOn) ambientStart(); else ambientStop();
  }, [phase, toneOn, ambientStart, ambientStop]);

  function resetSit() {
    accrued.current = 0; startedAt.current = null; logKey.current = null;
    setElapsedSec(0); setPhase('ready'); setLogState('idle'); setMessage(null); setError(null);
  }
  function begin() { setError(null); startedAt.current = Date.now(); setPhase('running'); }
  function pause() { accrued.current = measured(); startedAt.current = null; setElapsedSec(accrued.current); setPhase('paused'); }
  function resume() { startedAt.current = Date.now(); setPhase('running'); }
  function endEarly() {
    accrued.current = measured(); startedAt.current = null;
    setElapsedSec(accrued.current); setPhase('ended');
  }

  async function log() {
    if (logState !== 'idle' || !track) return;
    const performed = Math.min(goalSec, accrued.current);
    if (performed < 60) { setError('Under a minute — nothing to log.'); return; }
    setLogState('saving'); setError(null);
    if (!logKey.current) logKey.current = `sit-${Date.now()}`;
    const r = await lensRun('meditation', 'sessionLog', {
      trackId: track.trackId,
      title: track.title,
      category: preset ? preset.category : goal === 'breath' ? 'breathwork' : 'guided',
      goal,
      performedSeconds: performed,
      completedAt: new Date().toISOString(),
      logKey: logKey.current,
    });
    if (r.data?.ok === false || !r.data?.result) {
      setLogState('idle');
      setError(r.data?.error || 'Could not save this sit. Try again.');
      return;
    }
    setLogState('saved');
    setMessage(`Logged ${Math.floor(performed / 60)} min.`);
    onLogged?.();
    if (preset) {
      const entry = (r.data.result as { entry: { id: string } }).entry;
      const c = await lensRun('meditation', 'completeCourseDay', { courseId: preset.courseId, day: preset.day, sessionEntryId: entry.id });
      if (c.data?.ok === false) setError(c.data?.error || 'Course day not completed.');
      else { setMessage(`Course day ${preset.day} done.`); onPresetExit?.(); }
    }
  }

  const mm = String(Math.floor(elapsedSec / 60)).padStart(2, '0');
  const ss = String(elapsedSec % 60).padStart(2, '0');
  const btn = 'min-h-[44px] px-4 rounded-lg border border-white/30 text-sm flex items-center gap-2 disabled:opacity-40';
  const chip = (on: boolean) => `min-h-[44px] px-3 rounded-full border text-sm ${on ? 'bg-white/20 border-white/60' : 'border-white/20'}`;

  return (
    <section aria-label="Timed sit" className="space-y-4 max-w-xl">
      {preset && (
        <p className="text-sm">Course day {preset.day}: <strong>{preset.title}</strong> ({preset.minutes} min). Sit it through, then log — the day completes from the sit you did.
          {' '}<button type="button" onClick={() => onPresetExit?.()} className="underline">Back to course</button></p>
      )}

      {phase === 'ready' && !preset && (
        <>
          <div role="group" aria-label="What is it for?" className="flex flex-wrap gap-2">
            {GOALS.map((g) => <button key={g.id} aria-pressed={goal === g.id} onClick={() => setGoal(g.id)} className={chip(goal === g.id)}>{g.label}</button>)}
          </div>
          <div role="group" aria-label="How long?" className="flex flex-wrap gap-2">
            {DURATIONS.map((m) => <button key={m} aria-pressed={minutes === m} onClick={() => setMinutes(m)} className={chip(minutes === m)}>{m} min</button>)}
          </div>
        </>
      )}

      <div className="text-center py-4">
        <div className="text-xs opacity-70">{track?.title ?? 'A timed sit'}</div>
        <div role="timer" aria-label="Elapsed" className="text-5xl font-light tabular-nums">{mm}:{ss}</div>
        <div className="text-xs opacity-70">of {minutes} min · timer with sound{toneOn ? '' : ' (sound off)'}</div>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-2">
        {phase === 'ready' && <button onClick={begin} className={btn}><Play className="w-4 h-4" /> Begin</button>}
        {phase === 'running' && <button onClick={pause} className={btn}><Pause className="w-4 h-4" /> Pause</button>}
        {phase === 'paused' && <button onClick={resume} className={btn}><Play className="w-4 h-4" /> Resume</button>}
        {(phase === 'running' || phase === 'paused') && <button onClick={endEarly} className={btn}><Square className="w-4 h-4" /> End</button>}
        <button onClick={() => setToneOn((o) => !o)} aria-pressed={toneOn} className={btn}>Sound: {toneOn ? 'on' : 'off'}</button>
      </div>
      <p className="text-xs opacity-70 text-center">A tone bed made on your device, not a recording. A running sit survives switching places; a reload restarts it.</p>

      {phase === 'ended' && (
        <div className="rounded-lg border border-white/20 p-4 space-y-3">
          <p className="text-sm font-medium">{elapsedSec >= goalSec ? 'Finished.' : `You sat ${Math.floor(elapsedSec / 60)} min ${elapsedSec % 60} s.`}</p>
          {logState !== 'saved' && (
            <div className="flex flex-wrap gap-2">
              <button onClick={log} disabled={logState === 'saving' || elapsedSec < 60} className={btn}>
                {logState === 'saving' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} Log this sit
              </button>
              <button onClick={resetSit} className={btn}>Don&apos;t log</button>
            </div>
          )}
          {logState === 'saved' && <button onClick={resetSit} className={btn}>Sit again</button>}
        </div>
      )}
      {message && <p role="status" className="text-sm">{message}</p>}
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
    </section>
  );
}
