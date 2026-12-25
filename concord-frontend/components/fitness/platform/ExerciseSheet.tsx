'use client';

/** One exercise: how it's done, what it works, and every time this person has done it. */
import { useEffect, useState } from 'react';
import type { LiftProps } from './LiftRoom';
import { Card, day, saySet, Trend, weigh, type DoneSet, type Exercise, type LiftRecord } from './kit';
import css from './platform.module.css';

interface Got { exercise: Exercise; past: { sessionId: string; day: string; sets: DoneSet[]; pain: boolean; note: string | null }[]; record: LiftRecord | null }
const one = (x: { kg: number; reps: number }) => (x.kg > 0 && x.reps >= 1 && x.reps <= 12 ? (x.reps === 1 ? x.kg : x.kg * (1 + x.reps / 30)) : 0);
export default function ExerciseSheet({ b, look, go, id }: LiftProps & { id: string }) {
  const [got, setGot] = useState<Got | null>(null), [why, setWhy] = useState(''), u = b.settings.unit;
  useEffect(() => { let on = true; look<Got>('floor-exercise', { ex: id, name: id }).then((r) => { if (on) setGot(r); }, (e: Error) => { if (on) setWhy(e.message); }); return () => { on = false; }; }, [id, look]);
  const back = <button type="button" className={css.quiet} onClick={() => go('lift')}>{b.live ? `Back to ${b.live.name}` : 'Back'}</button>;
  if (!got) return <p className={css.none} role={why ? 'alert' : 'status'}>{why || 'Getting it off the wall…'} {why && back}</p>;
  const x = got.exercise, r = got.record, trend = x.mode === 'load' ? [...got.past].reverse().map((p) => ({ day: p.day, v: Math.max(...p.sets.map(one)) })).filter((p) => p.v > 0) : [];
  return (
    <div className={css.bench} data-two="">
      <section className={css.oak} aria-label={x.name}><div className={css.call}><div><p>{[x.does.join(', '), x.kit].filter(Boolean).join(' · ') || 'Your own exercise'}</p><h1>{x.name}</h1></div>{back}</div>
        <div className={css.panel}>{x.how?.length ? <ol className={css.how}>{x.how.map((s, i) => <li key={i}>{s}</li>)}</ol> : <p className={css.note}>You added this one, so there are no instructions for it.</p>}{x.helps.length > 0 && <p className={css.note}>Also works {x.helps.join(', ')}.</p>}</div></section>
      <aside className={css.col}>
        {trend.length > 1 && <Card title="Estimated single"><Trend dots={trend} from={trend[0].day} to={b.today} say={(v) => weigh(v, u)} label={`${x.name}: from ${weigh(trend[0].v, u)} to ${weigh(trend.at(-1)!.v, u)}`} /><p className={css.note}>Worked out from each session’s best set.</p></Card>}
        <Card title="Every time" aside={r && <span className={css.note}>{r.times} sets</span>}>{got.past.length ? <ol className={css.lastsets} data-many="">{got.past.slice(0, 20).map((p) => <li key={p.sessionId}><button type="button" onClick={() => go('lift', p.sessionId)}><time>{day(p.day)}</time><b>{p.sets.map((s) => saySet(s, x.mode, u)).join(', ')}</b>{p.note && <small>{p.note}</small>}{p.pain && <small className={css.warn}>Hurt</small>}</button></li>)}</ol> : <p className={css.note}>You haven’t done this one yet.</p>}</Card>
      </aside>
    </div>
  );
}
