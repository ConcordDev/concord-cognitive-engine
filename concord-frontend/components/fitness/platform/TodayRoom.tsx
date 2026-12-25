'use client';

/** What's next, how the week is going, and which muscles got the work. */
import Figure from './Figure';
import type { Log } from './LiftRoom';
import Records from './Records';
import { newId } from './held';
import { Card, Course, clock, day, far, goalText, heap, lasted, many, near, plusDays, speed, Trend, weekday, Weeks, weigh, type RoomProps } from './kit';
import css from './platform.module.css';

const LETTER = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
export default function TodayRoom(p: RoomProps & { log: Log }) {
  const { b, act, go, busy, log } = p, u = b.settings.unit, dist = b.settings.dist, n = b.next, monday = plusDays(b.today, -weekday(b.today)), w = b.week, a = b.activities[0], t = b.body.trend, weights = b.body.rows.filter((r) => r.kind === 'weight'), latest = weights.at(-1);
  const doIt = () => { if (n.act?.do === 'floor-start') void log('floor-start', { id: newId(), ...n.act.input }).then(() => go('lift')); else go(n.room); };
  const week = Array.from({ length: 7 }, (_, i) => { const d = plusDays(monday, i), did = [...b.sessions.filter((s) => s.day === d).map((s) => ({ id: s.id, room: 'lift' as const, text: s.name, sub: many(s.sets, 'set') })), ...b.activities.filter((x) => x.day === d).map((x) => ({ id: x.id, room: 'activities' as const, text: x.name, sub: x.km ? far(x.km, dist) : clock(x.secs) }))], plan = b.plan.days.filter((x) => x.date === d && ['today', 'ahead', 'missed', 'rest'].includes(x.state)); return { d, did, plan }; });
  const waiting = b.coaching.with.reduce((k, g) => k + g.sent.length, 0);
  return (
    <div className={css.bench}>
      <aside className={css.col}>
        <Card title="This week" aside={<span className={css.note}>from {day(monday)}</span>}>
          <dl className={css.sums}><div><dt>Sessions</dt><dd>{w.sessions + w.activities}</dd></div><div><dt>Lifted</dt><dd>{heap(w.kg, u)}</dd></div><div><dt>Covered</dt><dd>{far(w.km, dist)}</dd></div><div><dt>Time</dt><dd>{lasted(w.minutes)}</dd></div></dl>
          <Weeks label="Sessions in the last twelve weeks" rows={b.weeks.map((x) => ({ from: x.from, v: x.sessions + x.activities }))} say={(v) => many(v, 'session')} />
          {b.goals.map((g) => { const x = goalText(g, dist); return <div key={g.id} className={css.goal}><p><b>{x.now}</b> of {x.of} {x.when}{g.name && `, ${g.name}`}</p><i><b style={{ width: `${Math.min(100, (g.value / g.target) * 100)}%` }} /></i></div>; })}
          {!b.goals.length && <button type="button" className={css.link} onClick={() => go('plan', 'targets')}>Set a target</button>}
        </Card>
        {a && <Card title={a.name} aside={<span className={css.note}>{near(a.day, b.today)}</span>}><button type="button" className={css.run} onClick={() => go('activities', a.id)}><Course line={a.line} /><span><b>{a.km ? far(a.km, dist) : clock(a.secs)}</b>{a.km > 0 && <span>{clock(a.secs)}</span>}{speed(a, dist) && <small>{speed(a, dist)}</small>}{a.avgHr ? <small>{a.avgHr} average heart rate</small> : null}</span></button></Card>}
        <Card title="Body weight" aside={latest && <button type="button" className={css.link} onClick={() => go('body')}>Open</button>}>{latest ? <><p className={css.big}>{weigh(t.line.at(-1)?.kg ?? latest.value, u)}<small>7-day average</small></p><Trend dots={weights.map((r) => ({ day: r.day, v: r.value }))} line={t.line.map((r) => ({ day: r.day, v: r.kg }))} from={[plusDays(b.today, -56), weights[0].day].sort().at(-1)!} to={b.today} say={(v) => weigh(v, u)} label="Body weight, last eight weeks" /></> : <><p className={css.note}>Weigh in when you like. It shows the trend, not a judgement.</p><button type="button" className={css.quiet} onClick={() => go('body')}>Add a weight</button></>}</Card>
      </aside>
      <div className={css.col}>
        <section className={css.oak} aria-label="Next">
          <div className={css.call}><div><p>{day(b.today, { weekday: 'long' })}</p><h1>{n.text}</h1><p>{n.why}</p></div><button type="button" className={css.go} disabled={busy} onClick={doIt}>{n.room === 'lift' ? (b.live ? 'Back to it' : n.act ? 'Start' : 'Go to the platform') : n.room === 'plan' ? 'Open the plan' : 'Log it'}</button></div>
          <ol className={css.seven}>{week.map(({ d, did, plan }, i) => <li key={d} data-empty={(!did.length && !plan.length) || undefined} data-now={d === b.today || undefined} data-past={d < b.today || undefined}><span>{LETTER[i]}<i>{Number(d.slice(8))}</i></span>
            {did.map((x) => <button key={x.id} type="button" data-done="" onClick={() => go(x.room, x.id)}><b>{x.text}</b><small>{x.sub}</small></button>)}{plan.map((x) => <button key={x.id} type="button" data-state={x.state} onClick={() => go('plan', x.id)}><b>{x.title}</b><small>{x.state === 'missed' ? 'Went by' : x.state === 'rest' ? 'Rest' : x.km ? far(x.km, dist) : 'Planned'}</small></button>)}</li>)}</ol>
        </section>
        {(b.plan.missed > 0 || waiting > 0) && <div className={css.notice}>{b.plan.missed > 0 && <p>{many(b.plan.missed, 'planned day')} went by. <button type="button" className={css.link} onClick={() => go('plan')}>Move or let go</button></p>}{waiting > 0 && <p>Your coach sent {many(waiting, 'session')}. <button type="button" className={css.link} onClick={() => go('coach')}>Have a look</button></p>}</div>}
        <Card title="Muscles worked"><Figure b={b} onFigure={(f) => void act('floor-settings-save', { figure: f }, '')} /></Card>
      </div>
      <aside className={css.col}><Records {...p} /></aside>
    </div>
  );
}
