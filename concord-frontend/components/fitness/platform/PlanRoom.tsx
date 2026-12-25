'use client';

/** The weeks ahead. Days move, missed ones can be let go, and a block can be laid out from a few answers. */
import { useState } from 'react';
import type { Log } from './LiftRoom';
import { newId } from './held';
import { Card, day, far, Field, Fold, goalText, inDist, many, MOVES, near, num, plusDays, Remove, Slip, weekday, type PlanDay, type RoomProps } from './kit';
import css from './platform.module.css';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], KIND = { lift: 'Lift', run: 'Run', other: 'Something else', rest: 'Rest' };
type Built = { name: string; notes: string[]; days: { date: string; title: string; km?: number; minutes?: number; kind: PlanDay['kind']; note?: string }[] };
export default function PlanRoom(p: RoomProps & { log: Log }) {
  const { b, act, busy, open } = p, dist = b.settings.dist, monday = plusDays(b.today, -weekday(b.today)), last = b.plan.days.at(-1)?.date || b.today, span = Math.min(26, Math.max(4, Math.ceil((Date.parse(last) - Date.parse(monday)) / (7 * 86400000)) + 1)), [show, setShow] = useState(6), [adding, setAdding] = useState<string | null>(null), [undo, setUndo] = useState<Record<string, unknown> | null>(null), at = b.plan.days.find((d) => d.id === open) || null;
  const mend = (how: string) => void act('floor-plan-mend', { how }).then((r) => { if (r?.undo) setUndo(r.undo as Record<string, unknown>); });
  const from = b.plan.days.some((d) => d.date < monday && d.state === 'missed') ? plusDays(monday, -7) : monday;
  return (
    <div className={css.bench} data-two="">
      <div className={css.col}>
        {(b.plan.missed > 0 || undo) && <div className={css.notice} role="status">{b.plan.missed > 0 ? <><p>{many(b.plan.missed, 'planned day')} went by.</p><div className={css.row}><button type="button" className={css.go} disabled={busy} onClick={() => mend('shift')}>Pick up where I stopped</button><button type="button" className={css.quiet} disabled={busy} onClick={() => mend('skip')}>Let {b.plan.missed === 1 ? 'it' : 'them'} go</button></div></> : undo && <p>Changed your mind? <button type="button" className={css.link} disabled={busy} onClick={() => void act('floor-plan-unmend', undo).then((r) => { if (r) setUndo(null); })}>Put it back how it was</button></p>}</div>}
        <section className={css.card} aria-label="The weeks ahead"><header><h2>The weeks ahead</h2><button type="button" className={css.go} onClick={() => setAdding(adding ? null : b.today)}>{adding ? 'Close' : 'Add a day'}</button></header>
          {adding && <DayForm key={adding} {...p} date={adding} onDone={() => setAdding(null)} />}
          <div className={css.weeksgrid}><div aria-hidden="true">{DAYS.map((d) => <span key={d}>{d}</span>)}</div>
            {Array.from({ length: Math.min(show, span) }, (_, w) => plusDays(from, w * 7)).map((wk) => <ol key={wk} aria-label={`Week of ${day(wk)}`}>{Array.from({ length: 7 }, (_, i) => { const d = plusDays(wk, i), here = b.plan.days.filter((x) => x.date === d); return (
              <li key={d} data-now={d === b.today || undefined} data-past={d < b.today || undefined} data-empty={!here.length || undefined}><span>{Number(d.slice(8)) === 1 || i === 0 ? day(d, { weekday: undefined }) : Number(d.slice(8))}<em>{DAYS[i]}</em></span>
                {here.map((x) => <button key={x.id} type="button" data-kind={x.kind} data-state={x.state} aria-current={x === at || undefined} onClick={() => p.go('plan', x.id)}><b>{x.title}</b><small>{x.state === 'done' ? 'Done' : x.state === 'missed' ? 'Went by' : x.state === 'skipped' ? 'Let go' : x.km ? far(x.km, dist) : x.minutes ? `${x.minutes} min` : x.easy ? 'Easier' : ''}</small></button>)}
                {d >= b.today && <button type="button" className={css.plus} aria-label={`Add something on ${day(d)}`} onClick={() => setAdding(d)}>+</button>}</li>); })}</ol>)}</div>
          {span > show && <button type="button" className={css.quiet} onClick={() => setShow(span)}>Show all {span} weeks</button>}
        </section>
      </div>
      <aside className={css.col}>
        {at && <OneDay key={at.id} {...p} d={at} />}
        <Build {...p} />
        <Targets {...p} />
        {b.plan.plans.length > 0 && <Card title="Your plans"><ul className={css.pairs}>{b.plan.plans.map((x) => <li key={x.id}><span><b>{x.name}</b><small>{many(x.days, 'day')}</small></span><Remove what={x.name} busy={busy} onYes={() => void act('floor-plan-delete', { id: x.id })} />{x.notes.length > 0 && <p className={css.note}>{x.notes.join(' ')}</p>}</li>)}</ul></Card>}
      </aside>
    </div>
  );
}
function DayForm({ b, act, busy, date, was, onDone }: RoomProps & { date: string; was?: PlanDay; onDone: () => void }) {
  const [kind, setKind] = useState<PlanDay['kind']>(was?.kind || 'lift'), dist = b.settings.dist, routines = [...b.routines, ...b.starters];
  return (
    <Slip label={was ? 'Change this day' : 'A day for the plan'} keep onSave={async (f) => { const r = await act('floor-plan-day-save', { id: was?.id, date: f.get('date'), kind, title: f.get('title') || undefined, ...(kind === 'lift' ? { routineId: f.get('routine') } : {}), ...(kind === 'run' ? { distance: num(f.get('distance')) ?? '' } : {}), ...(kind === 'run' || kind === 'other' ? { minutes: num(f.get('minutes')) ?? 0 } : {}), note: f.get('note') }); if (r) onDone(); return r; }}>
      <div className={css.choice} data-wide="">{(Object.keys(KIND) as PlanDay['kind'][]).map((k) => <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}>{KIND[k]}</button>)}</div>
      <Field label="Day"><input name="date" type="date" required defaultValue={date} /></Field>
      {kind === 'lift' && <Field label="Workout"><select name="routine" defaultValue={was?.routineId || b.routines[0]?.id || b.starters[0]?.id}><option value="">Decide on the day</option>{routines.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></Field>}
      {kind !== 'rest' && <Field label="Call it"><input name="title" maxLength={120} defaultValue={was?.title || ''} placeholder={kind === 'lift' ? 'The workout’s name' : kind === 'run' ? 'Easy run' : 'Swim, class, climb'} /></Field>}
      {kind === 'run' && <Field label={`Distance, ${dist}`}><input name="distance" inputMode="decimal" defaultValue={was?.km ? inDist(was.km, dist) : ''} /></Field>}{(kind === 'run' || kind === 'other') && <Field label="Minutes"><input name="minutes" inputMode="numeric" defaultValue={was?.minutes || ''} /></Field>}
      <Field label="Note" wide><input name="note" maxLength={300} defaultValue={was?.note || ''} /></Field><button type="submit" className={css.go} disabled={busy}>{was ? 'Save' : 'Add it'}</button>
    </Slip>
  );
}
function OneDay(p: RoomProps & { log: Log; d: PlanDay }) {
  const { b, d, act, busy, go, log, sample } = p, [edit, setEdit] = useState(false), openDay = d.state === 'today' || d.state === 'ahead' || d.state === 'missed';
  return (
    <Card title={d.title} aside={<span className={css.note}>{near(d.date, b.today)}</span>}>
      <p>{[KIND[d.kind], d.km && far(d.km, b.settings.dist), d.minutes && `${d.minutes} min`, d.lo && !/^main lifts/i.test(d.note || '') && `main lifts at ${d.lo === d.hi ? d.lo : `${d.lo} to ${d.hi}`} reps`, d.from && `from ${d.from}`].filter(Boolean).join(' · ')}</p>{d.note && <p className={css.note}>{d.note}</p>}
      <div className={css.row}>
        {d.state === 'done' && d.doneId && <button type="button" className={css.go} onClick={() => go(d.kind === 'lift' ? 'lift' : 'activities', d.doneId)}>See what you did</button>}
        {openDay && d.kind === 'lift' && !b.live && <button type="button" className={css.go} disabled={busy} onClick={() => void log('floor-start', { id: newId(), planDayId: d.id }).then(() => go('lift'))}>Start it now</button>}
        {openDay && (d.kind === 'run' || d.kind === 'other') && <button type="button" className={css.go} onClick={() => go('activities', 'type')}>Log it</button>}
        <button type="button" className={css.quiet} aria-expanded={edit} onClick={() => setEdit(!edit)}>{edit ? 'Close' : 'Change'}</button><Remove what={d.title} label="Take out" busy={busy} onYes={() => void act('floor-plan-day-delete', { id: d.id }).then((r) => { if (r) go('plan'); })} />
      </div>
      {edit && <DayForm {...p} date={d.date} was={d} onDone={() => setEdit(false)} />}
      {openDay && !edit && <Slip label="Move it" keep onSave={(f) => act('floor-plan-day-save', { id: d.id, date: f.get('date') })}><Field label="Move to"><input name="date" type="date" required defaultValue={d.date} /></Field><button type="submit" className={css.quiet} disabled={busy}>Move</button></Slip>}
      {openDay && !sample && d.kind !== 'rest' && (d.calendar ? <p>On your calendar. <button type="button" className={css.link} disabled={busy} onClick={() => void act('floor-plan-calendar', { id: d.id, remove: true })}>Take it off</button></p> : <Slip label="Put it on my calendar" keep onSave={(f) => act('floor-plan-calendar', { id: d.id, time: f.get('time') || undefined })}><Field label="Time (empty for all day)"><input name="time" type="time" /></Field><button type="submit" className={css.quiet} disabled={busy}>Put it on my calendar</button></Slip>)}
    </Card>
  );
}
function Build({ b, act, look, busy, say }: RoomProps) {
  const [aim, setAim] = useState('strength'), [days, setDays] = useState([0, 2, 4]), [got, setGot] = useState<{ plan: Built; input: Record<string, unknown> } | null>(null), dist = b.settings.dist, lifting = aim === 'strength' || aim === 'muscle';
  return <Card title="Lay out a block"><Fold title={got ? 'Change the answers' : 'Build me a plan'} start={false}>{(close) => <Slip label="Build me a plan" keep onSave={async (f) => { const input = { aim, days, weeks: num(f.get('weeks')), start: f.get('start'), longest: num(f.get('longest')) ?? undefined, routineIds: f.getAll('routine') }; try { setGot({ ...(await look<{ plan: Built }>('floor-plan-build', { ...input, look: true })), input }); close(); say(''); } catch (e) { say((e as Error).message, true); } return null; }}>
      <Field label="To" wide><select name="aim" value={aim} onChange={(e) => setAim(e.target.value)}>{Object.entries(b.plan.aims).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></Field>
      <div className={css.choice} data-wide="" role="group" aria-label="On these days">{DAYS.map((d, i) => <button key={d} type="button" aria-pressed={days.includes(i)} onClick={() => setDays(days.includes(i) ? days.filter((x) => x !== i) : [...days, i])}>{d}</button>)}</div>
      <Field label="Weeks"><input name="weeks" inputMode="numeric" defaultValue={aim === 'half' ? 12 : 8} key={aim} /></Field><Field label="Starting"><input name="start" type="date" min={b.today} defaultValue={b.today} /></Field>
      {!lifting && <Field label={`Longest run lately, ${dist}`}><input name="longest" inputMode="decimal" defaultValue={b.records.runs.longest ? inDist(b.records.runs.longest.km, dist) : 3} /></Field>}
      {lifting && b.routines.length > 0 && <fieldset data-wide=""><legend>Take turns with</legend>{b.routines.map((r) => <label key={r.id} className={css.tick}><input type="checkbox" name="routine" value={r.id} defaultChecked />{r.name}</label>)}</fieldset>}
      <button type="submit" className={css.go}>Show me</button></Slip>}</Fold>
    {got && <div className={css.stack}><p><b>{got.plan.name}</b>, {many(got.plan.days.length, 'day')}</p><ol className={css.built}>{got.plan.days.slice(0, 40).map((d, i) => <li key={i}><time>{day(d.date)}</time><b>{d.title}</b><span>{d.km ? far(d.km, dist) : d.minutes ? `${d.minutes} min` : ''}</span></li>)}</ol>{got.plan.notes.map((n) => <p key={n} className={css.note}>{n}</p>)}<div className={css.row}><button type="button" className={css.go} disabled={busy} onClick={() => void act('floor-plan-build', got.input).then((r) => { if (r) setGot(null); })}>Put it in my plan</button><button type="button" className={css.link} onClick={() => setGot(null)}>No thanks</button></div></div>}
    {!got && <p className={css.note}>Rules you can read, not a black box. Long runs grow gently and every fourth week is easier.</p>}</Card>;
}
function Targets({ b, act, busy, open }: RoomProps) {
  const dist = b.settings.dist, [metric, setMetric] = useState('sessions');
  return (
    <Card title="Targets">{b.goals.length > 0 && <ul className={css.pairs}>{b.goals.map((g) => { const x = goalText(g, dist); return <li key={g.id}><span><b>{x.now} of {x.of}</b><small>{[g.name, g.kind && MOVES[g.kind], x.when].filter(Boolean).join(', ')}</small></span><Remove what="this target" busy={busy} onYes={() => void act('floor-goal-delete', { id: g.id })} /></li>; })}</ul>}
      <Fold title="Add a target" start={open === 'targets'}>{(close) => <Slip label="Add a target" onSave={async (f) => { const r = await act('floor-goal-save', { metric, target: num(f.get('target')), period: f.get('period'), kind: f.get('kind') || undefined }); if (r) close(); return r; }}><Field label="Count"><select name="metric" value={metric} onChange={(e) => setMetric(e.target.value)}><option value="sessions">Sessions of any kind</option><option value="distance">Distance</option><option value="duration">Hours</option><option value="elevation">Climb</option></select></Field><Field label={{ sessions: 'How many', distance: `How far, ${dist}`, duration: 'How many hours', elevation: 'Metres' }[metric]!}><input name="target" inputMode="decimal" required /></Field><Field label="Each"><select name="period"><option value="week">Week</option><option value="month">Month</option><option value="year">Year</option></select></Field>{metric !== 'sessions' && <Field label="Of"><select name="kind"><option value="">Anything</option>{Object.entries(MOVES).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></Field>}<button type="submit" className={css.go} disabled={busy}>Set it</button></Slip>}</Fold></Card>
  );
}
