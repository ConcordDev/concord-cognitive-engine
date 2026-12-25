'use client';

/** Both ends of coaching. A member chooses what's seen; a coach sees totals, and one person when they look for them. */
import { useState } from 'react';
import OldCoach from './OldCoach';
import { Card, clock, Copy, day, far, Field, Fold, lasted, many, MILE, num, plusDays, Remove, saySet, Slip, speed, Trend, weigh, type DoneSet, type Group, type Mode, type MyCoach, type RoomProps, type Shares } from './kit';
import css from './platform.module.css';

export default function CoachRoom(p: RoomProps) {
  const { b, act, busy, sample } = p, c = b.coaching;
  if (sample) return <Preview {...p} />;
  return (
    <div className={css.bench} data-two="">
      <div className={css.col}>{c.mine.map((g) => <Mine key={g.id} {...p} g={g} />)}
        <Card title={c.mine.length ? 'Another group' : 'Coach a group'}>{!c.mine.length && <p>Give people a code. They choose what you see, you send them workouts, and they decide whether to take them.</p>}<Fold title="Start a group">{(close) => <Slip label="Start a group" onSave={async (f) => { const r = await act('floor-group-save', { name: f.get('name'), coach: f.get('coach') }); if (r) close(); return r; }}><Field label="Group"><input name="name" required maxLength={80} placeholder="Tuesday strength" /></Field><Field label="Your name, as they know you"><input name="coach" required maxLength={60} defaultValue={b.settings.name || ''} /></Field><button type="submit" className={css.go} disabled={busy}>Start it</button></Slip>}</Fold></Card>
        <OldCoach /></div>
      <aside className={css.col}>{c.with.map((g) => <With key={g.id} {...p} g={g} />)}<Join {...p} /></aside>
    </div>
  );
}
/** Works on the sample's own log: tick a box and see exactly what a coach would. */
function Preview({ b }: RoomProps) {
  const [on, setOn] = useState<Shares>({ sessions: true, lifts: false, runs: false, body: false }), u = b.settings.unit, dist = b.settings.dist, now = b.body.trend.line.at(-1), any = KEYS.some((k) => on[k]);
  return (
    <div className={css.bench} data-two="">
      <Card title="What your coach would see">
        {!any && <p>Your name, and nothing else.</p>}
        {on.sessions && <ul className={css.pairs}>{b.sessions.slice(0, 4).map((s) => <li key={s.id}><span><b>{s.name}</b><small>{day(s.day)}{s.minutes ? `, ${lasted(s.minutes)}` : ''}</small>{on.lifts && s.lifts.map((l) => <small key={l.id}>{l.name}: {l.sets.filter((x) => x.kind !== 'warmup').map((x) => saySet(x, l.mode, u)).join(', ')}</small>)}</span></li>)}</ul>}
        {on.runs && <ul className={css.pairs}>{b.activities.slice(0, 4).map((a) => <li key={a.id}><span><b>{a.name}</b><small>{day(a.day)}, {far(a.km, dist)} in {clock(a.secs)}</small></span></li>)}</ul>}
        {on.body && now && <p>Body weight, {weigh(now.kg, u)} over the last seven days.</p>}
      </Card>
      <aside className={css.col}><Card title="You choose"><p>Join a coach with the code they give you, then tick what they may see. Try it.</p><div className={css.ticks}>{KEYS.map((k) => <label key={k} className={css.tick}><input name={k} type="checkbox" role="switch" checked={on[k]} onChange={(e) => setOn({ ...on, [k]: e.target.checked, ...(k === 'lifts' && e.target.checked ? { sessions: true } : {}), ...(k === 'sessions' && !e.target.checked ? { lifts: false } : {}) })} />{b.coaching.shares[k]}</label>)}</div><p className={css.note}>You can change it or leave whenever you like.</p></Card>
        <Card title="If you coach"><p>Give people a code. A group shows totals, and one person at a time when you look for them. You send workouts, and they decide whether to take them.</p><p className={css.note}>Joining and starting a group need real people, so they open with your own account.</p></Card></aside>
    </div>
  );
}
function Join({ b, act, look, busy }: RoomProps) {
  const [got, setGot] = useState<{ group: { name: string; coach: string }; in: boolean } | null>(null), [code, setCode] = useState(''), [why, setWhy] = useState('');
  return (
    <Card title="Join your coach">
      <form className={css.row} onSubmit={(e) => { e.preventDefault(); setWhy(''); look<typeof got>('floor-group-look', { code }).then(setGot, (x: Error) => { setGot(null); setWhy(x.message); }); }}><Field label="The code they gave you"><input name="code" value={code} onChange={(e) => { setCode(e.target.value); setGot(null); }} autoCapitalize="characters" autoComplete="off" /></Field><button type="submit" className={css.quiet} disabled={!code.trim()}>Find it</button></form>
      {why && <p className={css.warn} role="alert">{why}</p>}
      {got && (got.in ? <p>You’re already in {got.group.name}.</p> : <Slip label={`Join ${got.group.name}`} keep onSave={async (f) => { const r = await act('floor-group-join', { code, name: f.get('name'), shares: sharesFrom(f) }); if (r) { setGot(null); setCode(''); } return r; }}><p data-wide=""><b>{got.group.name}</b> with {got.group.coach}. What may {got.group.coach} see?</p><Ticks b={b} on={{ sessions: true, lifts: false, runs: false, body: false }} /><Field label="Your name, as they know you" wide><input name="name" required maxLength={60} defaultValue={b.settings.name || ''} /></Field><button type="submit" className={css.go} disabled={busy}>Join</button></Slip>)}
    </Card>
  );
}
const KEYS = ['sessions', 'lifts', 'runs', 'body'] as const, sharesFrom = (f: FormData) => Object.fromEntries(KEYS.map((k) => [k, f.get(k) === 'on'])) as Shares;
const Ticks = ({ b, on }: { b: RoomProps['b']; on: Shares }) => <div className={css.ticks} data-wide="">{KEYS.map((k) => <label key={k} className={css.tick}><input type="checkbox" role="switch" name={k} defaultChecked={on[k]} />{b.coaching.shares[k]}</label>)}</div>;
function With({ b, act, busy, g }: RoomProps & { g: MyCoach }) {
  return (
    <Card title={g.name} aside={<span className={css.note}>with {g.coach}</span>}>
      {g.sent.map((q) => <div key={q.id} className={css.sent}><p><b>{q.title}</b> for {day(q.date)}{q.lifts ? `, ${many(q.lifts, 'exercise')}` : q.km ? `, ${far(q.km, b.settings.dist)}` : ''}</p>{q.note && <p className={css.note}>{q.note}</p>}<div className={css.row}><button type="button" className={css.go} disabled={busy} onClick={() => void act('floor-group-answer', { id: g.id, sentId: q.id, take: true })}>Put it in my plan</button><button type="button" className={css.quiet} disabled={busy} onClick={() => void act('floor-group-answer', { id: g.id, sentId: q.id, take: false })}>Not this one</button></div></div>)}
      <Slip key={JSON.stringify(g.shares)} label={`What ${g.coach} sees`} keep onSave={(f) => act('floor-group-shares-save', { id: g.id, shares: sharesFrom(f) })}><p data-wide="">{g.coach} sees</p><Ticks b={b} on={g.shares} /><button type="submit" className={css.quiet} disabled={busy}>Save what they see</button></Slip>
      <Remove what={g.name} label="Leave" busy={busy} onYes={() => void act('floor-group-leave', { id: g.id })} />
    </Card>
  );
}
interface Person { id: string; name: string; joined: string; shares: Shares; weeks: { from: string; sessions: number; minutes: number }[] | null; sessions: { id: string; name: string; day: string; minutes: number | null; note: string | null; lifts: { name: string; mode: Mode; pain: boolean; sets: DoneSet[] }[] }[] | null; activities: { id: string; kind: string; name: string; day: string; km: number; secs: number }[] | null; weight: { day: string; kg: number }[] | null; sent: { id: string; title: string; date: string; state: string }[] }
const STATE: Record<string, string> = { waiting: 'No answer yet', taken: 'In their plan', done: 'Done', passed: 'Passed on it' };
function Mine(p: RoomProps & { g: Group }) {
  const { b, act, look, busy, say, g } = p, u = b.settings.unit, [hits, setHits] = useState<{ people: { id: string; name: string }[]; more: number } | null>(null), [who, setWho] = useState<Person | null>(null), open = (memberId: string) => look<{ person: Person }>('floor-group-person', { id: g.id, memberId }).then((r) => { setWho(r.person); setHits(null); }, (e: Error) => say(e.message, true));
  const km = (v: number | null) => (v === null ? undefined : b.settings.dist === 'mi' ? v * MILE : v);
  const send = (memberId: string | undefined, close: () => void) => <Slip label="Send something" onSave={async (f) => { const r = await act('floor-group-send', { id: g.id, memberId, routineId: f.get('routine') || undefined, title: f.get('title'), km: km(num(f.get('km'))), note: f.get('note'), date: f.get('date') }); if (r) { close(); if (memberId) void open(memberId); } return r; }}><Field label="Workout"><select name="routine"><option value="">Not a lifting workout</option>{[...b.routines, ...b.starters].map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></Field><Field label="Or say what"><input name="title" maxLength={120} placeholder="Easy run" /></Field><Field label={`Distance, ${b.settings.dist}`}><input name="km" inputMode="decimal" /></Field><Field label="For"><input name="date" type="date" min={b.today} defaultValue={plusDays(b.today, 1)} required /></Field><Field label="Note" wide><input name="note" maxLength={500} /></Field><button type="submit" className={css.go} disabled={busy}>Send it</button></Slip>;
  return (
    <Card title={g.name} aside={<span className={css.code}>{g.code}</span>}>
      <dl className={css.sums}><div><dt>Members</dt><dd>{g.members}</dd></div><div><dt>Show you when they train</dt><dd>{g.sharing}</dd></div><div><dt>Trained this week</dt><dd>{g.trained}</dd></div><div><dt>Time</dt><dd>{lasted(g.minutes)}</dd></div></dl>
      <div className={css.row}><Copy text={g.code} label="Copy the code" /><Fold title={g.members ? 'Send everyone something' : 'Details'}>{(close) => g.members ? send(undefined, close) : <p className={css.note}>Nobody has joined yet. Give out the code: they open Fitness, Coach, and type it in.</p>}</Fold></div>
      {g.members > 0 && <form className={css.row} role="search" onSubmit={(e) => { e.preventDefault(); const q = String(new FormData(e.currentTarget).get('q')); look<NonNullable<typeof hits>>('floor-group-find', { id: g.id, q }).then(setHits, (x: Error) => say(x.message, true)); }}><Field label="Find one person"><input name="q" type="search" minLength={2} required /></Field><button type="submit" className={css.quiet}>Find</button></form>}
      {hits && (hits.people.length ? <ul className={css.tabs}>{hits.people.map((x) => <li key={x.id}><button type="button" onClick={() => void open(x.id)}>{x.name}</button></li>)}{hits.more > 0 && <li className={css.note}>and {hits.more} more. Type more of the name.</li>}</ul> : <p className={css.note}>Nobody by that name.</p>)}
      {who && <section className={css.person} aria-label={who.name}><header><h3>{who.name}</h3><button type="button" className={css.link} onClick={() => setWho(null)}>Close</button></header>
        {who.weeks ? <p>{who.weeks.map((w) => `${w.sessions}`).join(', ')} sessions in the last four weeks.</p> : <p className={css.note}>They haven’t switched on when they train.</p>}
        {who.sessions?.map((s) => <details key={s.id}><summary>{day(s.day)}: {s.name}</summary>{s.lifts.map((l, i) => <p key={i}><b>{l.name}</b> {l.sets.filter((x) => x.kind !== 'warmup').map((x) => saySet(x, l.mode, u)).join(', ')}{l.pain && <em className={css.warn}> hurt</em>}</p>)}{s.note && <p className={css.note}>{s.note}</p>}</details>)}
        {who.activities?.map((a) => <p key={a.id}>{day(a.day)}: {a.name}, {far(a.km, b.settings.dist)} in {clock(a.secs)}{speed(a, b.settings.dist) && `, ${speed(a, b.settings.dist)}`}</p>)}
        {who.weight && who.weight.length > 0 && <Trend dots={who.weight.map((r) => ({ day: r.day, v: r.kg }))} from={who.weight[0].day} to={b.today} say={(v) => weigh(v, u)} label={`${who.name}, body weight`} />}
        {who.sent.length > 0 && <ul className={css.pairs}>{who.sent.map((q) => <li key={q.id}><span><b>{q.title}</b><small>{day(q.date)}</small></span><em>{STATE[q.state]}</em></li>)}</ul>}
        <div className={css.row}><Fold title={`Send ${who.name} something`}>{(close) => send(who.id, close)}</Fold><Remove what={who.name} label="Take out" busy={busy} onYes={() => void act('floor-group-remove', { id: g.id, memberId: who.id }).then((r) => { if (r) setWho(null); })} /></div></section>}
      {g.sent.length > 0 && <ul className={css.pairs}>{g.sent.map((q) => <li key={q.id}><span><b>{q.title}</b><small>{day(q.date)}, sent to {many(q.to, 'person', 'people')}</small></span><em>{q.taken} took it, {q.done} done</em></li>)}</ul>}
      <Fold title="Change the group">{(close) => <><Slip label="Change the group" keep onSave={async (f) => { const r = await act('floor-group-save', { id: g.id, name: f.get('name'), coach: f.get('coach') }); if (r) close(); return r; }}><Field label="Group"><input name="name" required defaultValue={g.name} /></Field><Field label="Your name"><input name="coach" required defaultValue={g.coach} /></Field><button type="submit" className={css.quiet} disabled={busy}>Save</button></Slip><div className={css.row}><button type="button" className={css.link} disabled={busy} onClick={() => void act('floor-group-save', { id: g.id, newCode: true })}>Make a new code</button><Remove what={g.name} busy={busy} onYes={() => void act('floor-group-delete', { id: g.id })} /></div></>}</Fold>
    </Card>
  );
}
