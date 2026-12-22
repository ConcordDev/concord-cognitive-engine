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
import './sit/sit.css';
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
  const R = 46;
  const C = 2 * Math.PI * R;
  const frac = goalSec > 0 ? Math.min(1, elapsedSec / goalSec) : 0;

  return (
    <section aria-label="Timed sit" className="sit" data-phase={phase}>
      {preset && (
        <p className="sit-course">Course day {preset.day}: <strong>{preset.title}</strong> ({preset.minutes} min). Sit it through, then log — the day completes from the sit you did.
          {' '}<button type="button" onClick={() => onPresetExit?.()}>Back to course</button></p>
      )}

      {phase === 'ready' && !preset && (
        <>
          <div role="group" aria-label="What is it for?" className="sit-for">
            {GOALS.map((g) => <button key={g.id} aria-pressed={goal === g.id} onClick={() => setGoal(g.id)} className="sit-chip">{g.label}</button>)}
          </div>
          <div role="group" aria-label="How long?" className="sit-for">
            {DURATIONS.map((m) => <button key={m} aria-pressed={minutes === m} onClick={() => setMinutes(m)} className="sit-chip">{m} min</button>)}
          </div>
        </>
      )}

      <div className="sit-orb">
        <span className="sit-ripple" aria-hidden="true" /><span className="sit-ripple" aria-hidden="true" /><span className="sit-ripple" aria-hidden="true" />
        <svg className="sit-ring" viewBox="0 0 100 100" aria-hidden="true">
          <circle className="sit-ring-track" cx="50" cy="50" r={R} />
          <circle className="sit-ring-fill" cx="50" cy="50" r={R} strokeDasharray={C} strokeDashoffset={C * (1 - frac)} />
        </svg>
        <div className="sit-read">
          <div className="sit-name">{track?.title ?? 'A timed sit'}</div>
          <div role="timer" aria-label="Elapsed" className="sit-time">{mm}:{ss}</div>
          <div className="sit-of">of {minutes} min · timer with sound{toneOn ? '' : ' (sound off)'}</div>
        </div>
      </div>

      <div className="sit-row">
        {phase === 'ready' && <button onClick={begin} className="sit-btn sit-go"><Play className="w-4 h-4" /> Begin</button>}
        {phase === 'running' && <button onClick={pause} className="sit-btn"><Pause className="w-4 h-4" /> Pause</button>}
        {phase === 'paused' && <button onClick={resume} className="sit-btn sit-go"><Play className="w-4 h-4" /> Resume</button>}
        {(phase === 'running' || phase === 'paused') && <button onClick={endEarly} className="sit-btn"><Square className="w-4 h-4" /> End</button>}
        <button onClick={() => setToneOn((o) => !o)} aria-pressed={toneOn} className="sit-btn">Sound: {toneOn ? 'on' : 'off'}</button>
      </div>
      <p className="sit-note">A tone bed made on your device, not a recording. A running sit survives switching places; a reload restarts it.</p>

      {phase === 'ended' && (
        <div className="sit-done">
          <p style={{ fontWeight: 600 }}>{elapsedSec >= goalSec ? 'Finished.' : `You sat ${Math.floor(elapsedSec / 60)} min ${elapsedSec % 60} s.`}</p>
          {logState !== 'saved' && (
            <div className="sit-row" style={{ marginTop: 0 }}>
              <button onClick={log} disabled={logState === 'saving' || elapsedSec < 60} className="sit-btn sit-go">
                {logState === 'saving' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} Log this sit
              </button>
              <button onClick={resetSit} className="sit-btn">Don&apos;t log</button>
            </div>
          )}
          {logState === 'saved' && <button onClick={resetSit} className="sit-btn">Sit again</button>}
        </div>
      )}
      {message && <p role="status" className="sit-msg">{message}</p>}
      {error && <p role="alert" className="sit-err">{error}</p>}
    </section>
  );
}
