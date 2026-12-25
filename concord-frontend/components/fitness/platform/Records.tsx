'use client';

/** The slate on the wall: what this person has done best, and when. */
import { useState } from 'react';
import { clock, day, far, saySet, Slate, weigh, type RoomProps } from './kit';
import css from './platform.module.css';

export default function Records({ b, go, only }: RoomProps & { only?: string[] }) {
  const u = b.settings.unit, [all, setAll] = useState(false), lifts = b.records.lifts, mine = only?.length ? [...lifts].sort((x, y) => Number(only.includes(y.key)) - Number(only.includes(x.key))) : lifts, runs = b.records.runs, best = (r: (typeof lifts)[number]) => r.heavy || r.most;
  const shown = all ? mine : mine.slice(0, only?.length ? 4 : 5), times = all ? runs.times : runs.times.slice(-3);
  if (!lifts.length && !runs.times.length && !runs.longest) return <Slate title="Records"><p className={css.chalknote}>The first time you do something, it goes up here.</p></Slate>;
  return (
    <Slate title="Records">
      <ul className={css.bests}>
        {shown.map((r) => { const m = best(r); return m && <li key={r.key}><button type="button" onClick={() => go('lift', `ex:${r.ex || r.name}`)}><span>{r.name}</span><b>{saySet(m, r.mode, u)}</b><time>{day(m.day, m.day.slice(0, 4) === b.today.slice(0, 4) ? {} : { year: 'numeric' })}</time>{r.one && r.one.reps > 1 && <small>about {weigh(r.one.est, u)} for one</small>}</button></li>; })}
        {times.map((t) => <li key={t.name}><button type="button" onClick={() => go('activities', t.activityId)}><span>{t.name}</span><b>{clock(t.secs)}</b><time>{day(t.day, {})}</time></button></li>)}
        {all && runs.longest && <li><button type="button" onClick={() => go('activities', runs.longest!.activityId)}><span>Longest run</span><b>{far(runs.longest.km, b.settings.dist)}</b><time>{day(runs.longest.day, {})}</time></button></li>}
      </ul>
      {all && runs.guess && <p className={css.chalknote}>From your {runs.guess.from}, about {runs.guess.times.map((t) => `${clock(t.secs)} for a ${t.name.toLowerCase()}`).join(', ')}. A guess from one time, and it runs hopeful for longer races.</p>}
      {all && <p className={css.chalknote}>Weight for one rep is worked out, not lifted (Epley: weight × (1 + reps ÷ 30)).</p>}
      {(lifts.length > shown.length || runs.times.length > times.length || all) && <button type="button" className={css.quiet} aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Fewer' : 'All records'}</button>}
    </Slate>
  );
}
