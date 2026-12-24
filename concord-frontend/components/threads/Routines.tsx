'use client';

/**
 * Steps taken again and again, as one button: what it will do before it's
 * pressed, saving one from the work on screen, and the list of them on Home.
 */

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Loader2, Zap } from 'lucide-react';
import { threadAct, type Routine, type RoutineDraft, type RoutineStep } from '@/lib/threads';
import { AppMark, hueOf } from './AppMark';
import css from './threads.module.css';

const hue = (steps: RoutineStep[]) => ({ '--h': hueOf(steps[0].app) }) as React.CSSProperties;
const escape = (close: () => void) => (e: React.KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
const STATES: Partial<Record<NonNullable<RoutineStep['state']>, string>> = { done: 'Done', off: 'Not possible here' };

/** What the button will do on this record. */
export function RoutineSheet({ routine, busy, run, remove, close }: { routine: Routine; busy: boolean; run: () => void; remove: () => void; close: () => void }) {
  const go = useRef<HTMLButtonElement>(null), [sure, setSure] = useState(false);
  useEffect(() => { go.current?.focus(); }, []);
  return (
    <div role="group" aria-label={routine.name} className={css.sheet} style={hue(routine.steps)} onKeyDown={escape(close)}>
      <div className={css.does}>
        <h3>What “{routine.name}” does</h3>
        <ol>{routine.steps.map((s, i) => (
          <li key={i} data-state={s.state}><AppMark app={s.app} size={24} /><span>{s.label}</span><small>{s.state === 'done' && <Check aria-hidden />}{(s.state && STATES[s.state]) ?? (s.asks ? 'Stops for you' : '')}</small></li>
        ))}</ol>
        {routine.why && <p>{routine.why}</p>}
      </div>
      <div className={css.press}>
        <button ref={go} type="button" className={css.go} disabled={busy || !!routine.why} onClick={run}>{busy ? <Loader2 className={css.spin} aria-hidden /> : <Zap aria-hidden />}{routine.begun ? 'Carry on' : routine.name}</button>
        <button type="button" onClick={close} disabled={busy}>Not now</button>
        <button type="button" disabled={busy} onBlur={() => setSure(false)} onClick={() => (sure ? remove() : setSure(true))}>{sure ? 'Press again to delete it' : 'Delete button'}</button>
      </div>
    </div>
  );
}

/** Save the steps already taken on this work. */
export function KeepSheet({ draft, busy, save, close }: { draft: RoutineDraft; busy: boolean; save: (name: string, asks: string[]) => void; close: () => void }) {
  const [name, setName] = useState(draft.name), [asks, setAsks] = useState(() => draft.steps.map((s) => s.asks));
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => { box.current?.select(); }, []);
  const submit = (e: FormEvent) => { e.preventDefault(); if (!busy && name.trim()) save(name, draft.steps.filter((_, i) => asks[i]).map((s) => s.step)); };
  return (
    <form aria-label="Save as one button" className={css.sheet} style={hue(draft.steps)} onSubmit={submit} onKeyDown={escape(close)}>
      <div className={css.fields}><label data-long>Name of the button<input ref={box} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} autoComplete="off" /></label></div>
      <div className={css.does}>
        <h3>Next time, stop and ask me before</h3>
        <ol>{draft.steps.map((s, i) => (
          <li key={i}><label><input type="checkbox" checked={asks[i]} disabled={s.always} onChange={() => setAsks(asks.map((a, j) => (j === i ? !a : a)))} /><AppMark app={s.app} size={24} /><span>{s.label}</span></label>{s.always && <small>Always yours to press</small>}</li>
        ))}</ol>
      </div>
      <div className={css.press}>
        <button type="submit" className={css.go} disabled={busy || !name.trim()}>{busy && <Loader2 className={css.spin} aria-hidden />}Save button</button>
        <button type="button" onClick={close} disabled={busy}>Not now</button>
      </div>
    </form>
  );
}

interface Saved { routines: { id: string; name: string; starts: string; app: string; appName: string; steps: RoutineStep[] }[] }
const KEY = ['thread-routines'];

/** Every button this person has saved, on Home. */
export function SavedButtons() {
  const client = useQueryClient();
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [problem, setProblem] = useState('');
  const { data, isError, refetch } = useQuery({ queryKey: KEY, enabled: open, staleTime: 10_000, retry: 1, queryFn: () => threadAct<Saved>('routines') });
  const remove = async (id: string) => {
    setBusy(true); setProblem('');
    try { client.setQueryData<Saved>(KEY, await threadAct<Saved>('routine-remove', { id })); void client.invalidateQueries({ queryKey: ['thread'] }); } catch (e) { setProblem((e as Error).message); }
    setBusy(false);
  };
  return (
    <details className={css.rules} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Buttons you’ve saved</summary>
      {isError && !data ? <p className={css.quiet} role="alert">Your buttons didn’t load. <button type="button" onClick={() => void refetch()}>Try again</button></p> : data && (
        <>
          {!data.routines.length && <p className={css.quiet}>None yet. Take two or more steps on some work and its thread will offer to save them as one button.</p>}
          {data.routines.length > 0 && (
            <ul>{data.routines.map((r) => (
              <li key={r.id}><span className={css.title}><b>{r.name}</b><small>{r.steps.map((s) => s.label).join(', then ')}. Starts from a {r.starts.toLowerCase()} in {r.appName}.</small></span>
                <button type="button" className={css.drops} disabled={busy} aria-label={`Delete “${r.name}”`} onClick={() => void remove(r.id)}>Delete</button></li>
            ))}</ul>
          )}
          {problem && <p className={css.quiet} role="alert">{problem}</p>}
        </>
      )}
    </details>
  );
}
