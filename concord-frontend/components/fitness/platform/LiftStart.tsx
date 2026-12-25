'use client';

/** Nothing on the platform yet: what's planned, the person's own workouts, four ready-made ones, and everything done before. */
import { useState } from 'react';
import type { LiftProps } from './LiftRoom';
import Records from './Records';
import { newId } from './held';
import { readSessions } from './files';
import { aimed, Card, FEELS, Fold, heap, lasted, many, near, type Routine, type Unit } from './kit';
import css from './platform.module.css';

export default function LiftStart(p: LiftProps) {
  const { b, log, go, busy, sample } = p, u = b.settings.unit, planned = b.plan.days.filter((d) => d.kind === 'lift' && (d.state === 'today' || d.state === 'missed')).slice(-2), [more, setMore] = useState(12), live = b.live;
  const start = (input: Record<string, unknown>) => void log('floor-start', { id: newId(), clock: new Date().toTimeString().slice(0, 5), ...input }).then(() => go('lift')), all = [...b.routines, ...b.starters];
  return (
    <div className={css.bench} data-two="">
      <div className={css.col}>
        <section className={css.oak} aria-label="Start lifting">
          <div className={css.call}><div><p>{near(b.today, b.today)}</p><h1>{planned[0]?.state === 'today' ? planned[0].title : 'Step on'}</h1>{planned[0]?.state === 'today' && <p>In your plan for today</p>}</div>
            <div className={css.row}>{live ? <button type="button" className={css.go} onClick={() => go('lift')}>Back to {live.name}</button> : <>{planned.map((d) => <button key={d.id} type="button" className={css.go} disabled={busy} onClick={() => start({ planDayId: d.id })}>Start {d.title}{d.state === 'missed' ? `, from ${near(d.date, b.today)}` : ''}</button>)}<button type="button" className={planned.length ? css.quiet : css.go} disabled={busy} onClick={() => start({})}>Start empty</button></>}</div></div>
          <div className={css.shelf}>{all.map((r) => <Workout key={r.id} r={r} own={b.routines.includes(r)} shared={!!b.shared[r.id]} busy={busy || !!live} today={b.today} onStart={() => start({ routineId: r.id })} onOpen={() => (b.routines.includes(r) ? go('lift', r.id) : void p.act('floor-routine-save', { name: `${r.name}, mine`, about: r.about, lifts: r.lifts }).then((x) => { const id = (x?.routine as { id?: string } | undefined)?.id; if (id) go('lift', id); }))} />)}
            <button type="button" className={css.blank} onClick={() => go('lift', 'new-workout')}>Build a workout</button></div>
        </section>
        <Card title="Done before" aside={b.sessionCount > 0 && <span className={css.note}>{many(b.sessionCount, 'session')}</span>}>
          {b.sessions.length ? <ul className={css.log}>{b.sessions.slice(0, more).map((s) => <li key={s.id}><button type="button" onClick={() => go('lift', s.id)}><time>{near(s.day, b.today)}</time><b>{s.name}</b><small>{s.lifts.map((l) => l.name).join(', ')}</small><span>{many(s.sets, 'set')}</span><span>{s.kg ? heap(s.kg, u) : ''}</span><span>{s.minutes ? lasted(s.minutes) : ''}</span><em>{s.effort ? FEELS[s.effort] : ''}</em></button></li>)}</ul> : <p className={css.note}>Your sessions gather here, newest first.</p>}
          <div className={css.row}>{b.sessionCount > more && <button type="button" className={css.quiet} onClick={() => { setMore(more + 24); if (more + 24 > b.sessions.length) p.older('sessions', b.sessions.length + 60); }}>Show more</button>}{!sample && <BringIn {...p} />}</div>
        </Card>
      </div>
      <aside className={css.col}><Records {...p} /></aside>
    </div>
  );
}
function Workout({ r, own, shared, busy, today, onStart, onOpen }: { r: Routine; own: boolean; shared: boolean; busy: boolean; today: string; onStart: () => void; onOpen: () => void }) {
  return (
    <article className={css.workout} data-own={own || undefined}><h3>{r.name}</h3><p>{own ? [r.last ? `Last done ${near(r.last, today).toLowerCase()}` : 'Not done yet', r.by && `from ${r.by}`, shared && 'shared'].filter(Boolean).join(' · ') : 'Ready-made'}</p>
      <ul>{r.lifts.slice(0, 5).map((l, i) => <li key={i}><span>{l.name}</span><b>{aimed(l, l.mode)}</b></li>)}{r.lifts.length > 5 && <li><span>and {many(r.lifts.length - 5, 'more', 'more')}</span></li>}</ul>
      <div className={css.row}><button type="button" className={css.go} disabled={busy} onClick={onStart} aria-label={`Start ${r.name}`}>Start</button><button type="button" className={css.link} onClick={onOpen} aria-label={own ? `Open ${r.name}` : `Make ${r.name} mine`}>{own ? 'Open' : 'Make it mine'}</button></div></article>
  );
}
/** Sessions from Strong or Hevy. Read here, shown first, then sent. */
function BringIn({ act, busy }: LiftProps) {
  const [got, setGot] = useState<ReturnType<typeof readSessions> | null>(null), [unit, setUnit] = useState<Unit>('kg'), [why, setWhy] = useState('');
  return <Fold title="Bring in your history">{(close) => <div className={css.stack}>
    <p className={css.note}>Strong and Hevy both export one .csv file. Pick it here and your sets, weights and dates come across.</p>
    <input type="file" accept=".csv,text/csv" aria-label="Your .csv file" onChange={(e) => { const f = e.target.files?.[0]; setGot(null); setWhy(''); if (f) void f.text().then((t) => { const r = readSessions(t); setGot(r); if (r.unit) setUnit(r.unit); }).catch((x: Error) => setWhy(x.message)); }} />
    {why && <p className={css.warn} role="alert">{why}</p>}
    {got && <><p><b>{many(got.sessions.length, 'session')}</b> from {got.from}, {got.sessions.reduce((n, s) => n + s.lifts.reduce((k, l) => k + l.sets.length, 0), 0).toLocaleString()} sets.</p>
      {!got.unit && <><p>The file doesn’t say which. Its weights are in</p><div className={css.choice}>{(['kg', 'lb'] as const).map((x) => <button key={x} type="button" aria-pressed={unit === x} onClick={() => setUnit(x)}>{x === 'kg' ? 'Kilograms' : 'Pounds'}</button>)}</div></>}
      <button type="button" className={css.go} disabled={busy} onClick={() => void act('floor-sessions-import', { from: got.from, sessions: got.sessions.slice(0, 2000).map((s) => ({ ...s, unit })) }).then((r) => { if (r) close(); })}>Add them to my log</button></>}
  </div>}</Fold>;
}
