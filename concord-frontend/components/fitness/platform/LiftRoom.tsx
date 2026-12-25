'use client';

/** The platform itself: one lift, its sets, the bar loaded to match, and the three lights. */
import { useEffect, useRef, useState } from 'react';
import Barbell from './Barbell';
import ExerciseSheet from './ExerciseSheet';
import Finder from './Finder';
import Lamps, { type Call } from './Lamps';
import LiftStart from './LiftStart';
import PastSession from './PastSession';
import Records from './Records';
import Rest, { type Resting } from './Rest';
import WorkoutForm from './WorkoutForm';
import { after, newId, waiting, type Held } from './held';
import { aimed, clock, day, Field, Fold, FEELS, heap, inUnit, lasted, many, Remove, saySet, SETS, Stepper, worked, type DoneSet, type Feel, type Lift, type RoomProps, type Session, type SetKind } from './kit';
import { barOf, gymPlates, warmups } from './plates';
import css from './platform.module.css';

export type Log = (action: string, input: Record<string, unknown>) => Promise<void>;
export interface LiftProps extends RoomProps { log: Log; call: Call; held: Held | null; rest: Resting | null; setRest: (r: Resting | null) => void }

export default function LiftRoom(p: LiftProps) {
  const { b, open, go } = p, live = b.live;
  if (open?.startsWith('ex:')) return <ExerciseSheet {...p} id={open.slice(3)} />;
  const past = b.sessions.find((x) => x.id === open); if (past) return <PastSession key={past.id} {...p} s={past} />;
  if (open === 'new-workout' || b.routines.some((r) => r.id === open)) return <WorkoutForm key={open} {...p} was={b.routines.find((r) => r.id === open) || null} />;
  return live && open !== 'start' ? <Under key={live.id} {...p} s={live} /> : <LiftStart {...p} go={go} />;
}

function Under(p: LiftProps & { s: Session }) {
  const { b, s, log, call, held, rest, setRest, busy, go } = p, u = b.settings.unit, [chosen, choose] = useState<string | null>(null), [adding, setAdding] = useState(!s.lifts.length), [edit, setEdit] = useState<string | null>(null), [order, setOrder] = useState(false);
  // Picks up at the lift the last set belongs to, or the one after it.
  const lastSet = s.lifts.flatMap((l) => l.sets.map((x) => ({ x, l }))).sort((x, y) => String(x.x.at).localeCompare(String(y.x.at))).at(-1), auto = lastSet ? (lastSet.x.kind === 'warmup' ? lastSet.l.id : after(s, lastSet.l.id).liftId) : s.lifts[0]?.id;
  const l = s.lifts.find((x) => x.id === chosen) || s.lifts.find((x) => x.id === auto) || s.lifts[0] || null, mine = waiting(held), mins = useMinutes(s.start), heading = useRef<HTMLHeadingElement>(null), tried = useRef<{ liftId: string; weight: string; reps: string; secs: string; kind: SetKind; rir: string } | null>(null);
  const pick = (id: string | null) => { choose(id); setEdit(null); setAdding(false); };
  const save = (set: Record<string, unknown>, fresh: boolean) => { if (!l) return; void log('floor-set-save', { sessionId: s.id, liftId: l.id, unit: u, ...set, ...(fresh ? { id: newId(), fresh: true } : {}) }); setEdit(null); if (fresh) choose(set.kind === 'warmup' ? l.id : null); };
  const add = (x: { ex: string | null; name: string; mode: string }) => { const id = newId(); void log('floor-lift-add', { sessionId: s.id, id, ex: x.ex || undefined, name: x.name, mode: x.mode }); choose(id); setAdding(false); };
  const upNext = l && rest ? `${l.name}, ${worked(l).length + 1 > (l.aim?.sets || 99) ? 'another set' : `set ${worked(l).length + 1}${l.aim ? ` of ${l.aim.sets}` : ''}`}` : null;
  return (
    <div className={css.bench}>
      <aside className={css.col}>
        <section className={css.card} aria-label="This session"><header><h2>{s.name}</h2><span className={css.num}>{lasted(mins)}</span></header>
          <ol className={css.lifts}>{s.lifts.map((x, i) => <li key={x.id} data-pair={x.pair || undefined}>
            <button type="button" aria-current={x === l && !adding ? 'step' : undefined} onClick={() => { pick(x.id); heading.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' }); }}><b>{x.name}</b><span className={css.dots}>{Array.from({ length: Math.max(x.aim?.sets || 0, worked(x).length) }, (_, k) => <i key={k} data-on={k < worked(x).length || undefined} />)}<small>{x.aim ? `${worked(x).length} of ${x.aim.sets}` : many(worked(x).length, 'set')}</small></span></button>
            {order && <span className={css.row}><button type="button" className={css.quiet} aria-label={`Move ${x.name} up`} disabled={!i} onClick={() => void log('floor-lift-save', { sessionId: s.id, liftId: x.id, to: i - 1 })}>↑</button><button type="button" className={css.quiet} aria-label={`Move ${x.name} down`} disabled={i === s.lifts.length - 1} onClick={() => void log('floor-lift-save', { sessionId: s.id, liftId: x.id, to: i + 1 })}>↓</button><Remove what={x.name} label="Take out" busy={busy} onYes={() => { void log('floor-lift-delete', { sessionId: s.id, liftId: x.id }); choose(null); }} /></span>}
          </li>)}</ol>
          <div className={css.row}><button type="button" className={css.quiet} aria-expanded={adding} onClick={() => setAdding(!adding)}>Add exercise</button>{s.lifts.length > 0 && <button type="button" className={css.link} aria-pressed={order} onClick={() => setOrder(!order)}>{order ? 'Done' : 'Reorder'}</button>}</div>
          <p className={css.tally}><span><b>{s.sets}</b> {s.sets === 1 ? 'set' : 'sets'}</span>{s.kg > 0 && <span><b>{heap(s.kg, u)}</b> lifted</span>}</p>
        </section>
        <Finish {...p} s={s} />
      </aside>
      <section className={css.oak} aria-label={l?.name || s.name}>
        <div className={css.call}>
          <div><p>{s.name}{l?.pair ? ' · back to back' : ''}</p><h1 ref={heading}>{adding || !l ? 'What’s next?' : l.name}</h1>{l && !adding && <p>{[l.aim && aimed(l.aim, l.mode), `Rest ${clock(l.rest ?? b.settings.rest)}`].filter(Boolean).join(' · ')}</p>}</div>
          <Lamps call={call}><span>Three white lights mean Concord has your set.</span></Lamps>
        </div>
        {adding || !l ? <div className={css.panel}><Finder b={b} busy={busy} onPick={add} onClose={s.lifts.length ? () => setAdding(false) : undefined} /></div> : <>
          <div className={css.panel}>
            <Sets l={l} unit={u} mine={mine} edit={edit} onEdit={setEdit} onBack={(id) => void log('floor-set-delete', { sessionId: s.id, id, fresh: true })} />
            <Entry key={`${l.id}${l.sets.length}${edit}${call.at === 'red' ? call.n : ''}`} l={l} p={p} was={l.sets.find((x) => x.id === edit) || null} retry={call.at === 'red'} tried={call.at === 'red' && tried.current?.liftId === l.id ? tried.current : null} onTry={(t) => { tried.current = { ...t, liftId: l.id }; }} onSave={save} onCancel={() => setEdit(null)} />
          </div>
          {rest && <Rest key={rest.ends + (rest.left ?? 0)} rest={rest} set={setRest} next={upNext} />}
          <LiftNotes key={`n${l.id}`} l={l} s={s} log={log} go={go} busy={busy} />
        </>}
      </section>
      <aside className={css.col}><Records {...p} only={s.lifts.map((x) => x.key)} />
        {l?.last && <section className={css.card} aria-label="Last time"><header><h2>Last time</h2><span className={css.note}>{day(l.last.day)}</span></header><ol className={css.lastsets}>{l.last.sets.map((x, i) => <li key={x.id}><span>{i + 1}</span><b>{saySet(x, l.mode, u)}</b>{x.rir !== null && <small>{x.rir} left</small>}</li>)}</ol>{l.last.note && <p className={css.note}>{l.last.note}</p>}{l.last.pain && <p className={css.warn}>You marked pain.</p>}</section>}
      </aside>
    </div>
  );
}
function useMinutes(start: string | null) { const [n, set] = useState(0); useEffect(() => { const tick = () => set(start ? Math.max(0, (Date.now() - Date.parse(start)) / 60_000) : 0); tick(); const t = window.setInterval(tick, 20_000); return () => window.clearInterval(t); }, [start]); return n; }

function Sets({ l, unit, mine, edit, onEdit, onBack }: { l: Lift; unit: 'kg' | 'lb'; mine: Set<string>; edit: string | null; onEdit: (id: string | null) => void; onBack: (id: string) => void }) {
  if (!l.sets.length) return null; let n = 0;
  return (
    <table className={css.sets}><thead><tr><th>Set</th><th>{l.mode === 'time' ? 'Held' : l.mode === 'body' ? 'Reps' : 'Weight × reps'}</th><th>Left in you</th><th data-wide="">Last time</th><th><span className="sr-only">State</span></th></tr></thead>
      <tbody>{l.sets.map((x) => { const no = x.kind === 'warmup' ? null : ++n, was = no ? l.last?.sets[no - 1] : null, here = mine.has(x.id); return (
        <tr key={x.id} data-edit={edit === x.id || undefined}><td><span className={css.no} data-kind={x.kind}>{no ?? 'W'}</span></td><td><b>{saySet(x, l.mode, unit)}</b>{(x.kind === 'drop' || x.kind === 'fail') && <small>{SETS[x.kind]}</small>}</td><td>{x.rir ?? '·'}</td><td data-wide="">{was ? saySet(was, l.mode, unit) : '·'}</td>
          <td><span className={css.state} data-here={here || undefined}>{here ? 'Waiting' : <><i /><i /><i /><span className="sr-only">Saved</span></>}</span><button type="button" className={css.link} aria-label={`Change ${no ? `set ${no}` : 'warm-up'}`} onClick={() => onEdit(edit === x.id ? null : x.id)}>Change</button><button type="button" className={css.link} aria-label={`Take back ${no ? `set ${no}` : 'warm-up'}`} onClick={() => onBack(x.id)}>Undo</button></td></tr>); })}</tbody></table>
  );
}

/** The set about to happen. It opens on last time's numbers, or the next step worked out from them. */
type Typed = { weight: string; reps: string; secs: string; kind: SetKind; rir: string };
function Entry({ l, p, was, retry, tried, onTry, onSave, onCancel }: { l: Lift; p: LiftProps; was: DoneSet | null; retry: boolean; tried: Typed | null; onTry: (t: Typed) => void; onSave: (set: Record<string, unknown>, fresh: boolean) => void; onCancel: () => void }) {
  const { b } = p, s = b.settings, u = s.unit, here = worked(l), prev = was || here.at(-1) || null, last = l.last?.sets[here.length] || l.last?.sets.at(-1) || null, shown = (kg: number) => (kg ? String(inUnit(kg, u)) : ''), bar = barOf(s), plates = s.plates || gymPlates(u);
  const [weight, setWeight] = useState(tried?.weight ?? shown(prev ? prev.kg : l.next?.kg ?? last?.kg ?? 0)), [reps, setReps] = useState(tried?.reps ?? String((was ? was.reps : l.mode === 'time' ? 0 : l.next?.reps ?? here.at(-1)?.reps ?? last?.reps ?? l.aim?.hi) || '')), [secs, setSecs] = useState(tried?.secs ?? String((was ? was.secs : l.mode === 'time' ? l.next?.secs ?? here.at(-1)?.secs ?? last?.secs ?? l.aim?.lo : 0) || ''));
  const [kind, setKind] = useState<SetKind>(tried?.kind || was?.kind || 'work'), [rir, setRir] = useState(tried?.rir ?? (was?.rir != null ? String(was.rir) : '')), [bad, setBad] = useState(''), [since, setSince] = useState<number | null>(null), [ran, setRan] = useState(0);
  useEffect(() => { if (since === null) return; const t = window.setInterval(() => setRan(Math.round((Date.now() - since) / 1000)), 200); return () => window.clearInterval(t); }, [since]);
  const w = Number(weight.replace(',', '.')) || 0, first = p.b.sessions.length === 0 && !b.often.length, ups = l.mode === 'load' && !l.sets.length && !was && kind === 'work' && w ? warmups(w, bar, plates) : [], done = l.sets.filter((x) => x.kind === 'warmup'), onBar = l.mode === 'load' && isBarbell(l), no = was ? l.sets.filter((x) => x.kind !== 'warmup').indexOf(was) + 1 : here.length + 1;
  const go = () => { const r = Number(reps) || 0, t = Number(secs) || 0; if (l.mode === 'time' ? !t : !r) { setBad(l.mode === 'time' ? 'How many seconds did you hold it?' : 'How many reps did you get?'); return; } onTry({ weight, reps, secs, kind, rir }); onSave({ ...(was ? { id: was.id } : {}), weight: w, ...(l.mode === 'time' ? { secs: t } : { reps: r }), kind, rir: rir === '' ? null : Number(rir) }, !was); };
  return (
    <form className={css.entry} aria-label={was ? 'Change this set' : 'Log a set'} data-retry={retry || undefined} onSubmit={(e) => { e.preventDefault(); go(); }}>
      {!was && l.next && !here.length && <p className={css.why} data-hold={l.next.hold || undefined}>{l.next.why}</p>}
      {ups.length > 0 && <div className={css.ups}><span>Warm up</span>{ups.map((x) => <button key={x.weight} type="button" className={css.quiet} onClick={() => onSave({ weight: x.weight, reps: x.reps, kind: 'warmup' }, true)}>{x.weight} × {x.reps}</button>)}</div>}
      {!ups.length && done.length > 0 && !here.length && !was && <p className={css.why}>Warmed up. {l.next ? l.next.why : ''}</p>}
      <div className={css.now}><span className={css.no} data-now="">{kind === 'warmup' ? 'W' : no}</span>
        {(l.mode !== 'body' || w > 0) && l.mode !== 'time' && <Stepper label="Weight" value={weight} onChange={setWeight} step={u === 'lb' ? 5 : 2.5} unit={u} max={1500} decimals />}
        {l.mode === 'time' ? <><Stepper label="Seconds" value={since !== null ? String(ran) : secs} onChange={setSecs} step={5} max={3600} /><button type="button" className={css.quiet} onClick={() => { if (since === null) { setRan(0); setSince(Date.now()); } else { setSecs(String(ran)); setSince(null); } }}>{since === null ? 'Start the hold' : 'Stop'}</button></> : <Stepper label="Reps" value={reps} onChange={setReps} step={1} max={500} />}
        <button type="submit" className={css.go}>{was ? 'Save the change' : 'Log set'}</button>{was && <button type="button" className={css.link} onClick={onCancel}>Leave it</button>}
      </div>
      {bad && <p className={css.warn} role="alert">{bad}</p>}
      {onBar && <Barbell weight={w} s={s} onPick={(x) => setWeight(String(x))} />}
      <div className={css.fine}>
        <label><span>Reps left in you</span><select name="rir" value={rir} onChange={(e) => setRir(e.target.value)}><option value="">Not saying</option>{[0, 1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n === 0 ? 'None' : n === 5 ? '5 or more' : n}</option>)}</select></label>
        <label><span>Kind of set</span><select name="kind" value={kind} onChange={(e) => setKind(e.target.value as SetKind)}>{(Object.keys(SETS) as SetKind[]).map((k) => <option key={k} value={k}>{SETS[k]}</option>)}</select></label>
        {l.mode === 'body' && w === 0 && <label><span>Added weight, {u}</span><input name="weight" value={weight} inputMode="decimal" onChange={(e) => setWeight(e.target.value.replace(/[^\d.,]/g, ''))} /></label>}
        {first && <p className={css.note}>Start with a weight you’re sure of. Next time this shows what you did.</p>}
      </div>
    </form>
  );
}
const isBarbell = (l: Lift) => /barbell|deadlift|squat|bench press|military|clean|snatch|jerk|thruster/i.test(`${l.ex || ''} ${l.name}`) && !/dumbbell|kettlebell|machine|bodyweight|cable|smith|goblet|band|plyo|trap bar/i.test(`${l.ex || ''} ${l.name}`);

function LiftNotes({ l, s, log, go, busy }: { l: Lift; s: Session; log: Log; go: LiftProps['go']; busy: boolean }) {
  return (
    <div className={css.under}>
      <button type="button" className={css.quiet} aria-pressed={l.pain} onClick={() => void log('floor-lift-save', { sessionId: s.id, liftId: l.id, pain: !l.pain })}>{l.pain ? 'Marked as painful' : 'This hurts'}</button>
      <button type="button" className={css.quiet} onClick={() => go('lift', `ex:${l.ex || l.name}`)}>How to do it</button>
      <Fold title={l.note ? 'Note' : 'Add a note'}>{(close) => <form className={css.row} onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); void log('floor-lift-save', { sessionId: s.id, liftId: l.id, note: String(f.get('note') || ''), rest: Number(f.get('rest')) || 0 }); close(); }}><Field label="Note, shown next time" wide><input name="note" maxLength={400} defaultValue={l.note || ''} placeholder="Seat on 4, narrow grip" /></Field><Field label="Rest, seconds"><input name="rest" type="number" min={0} max={900} step={5} defaultValue={l.rest ?? 120} /></Field><button type="submit" className={css.go} disabled={busy}>Save</button></form>}</Fold>
      {l.pain && <p className={css.warn}>Stop if it’s sharp or getting worse. Nothing here will tell you to add weight to this next time.</p>}
    </div>
  );
}
function Finish({ s, log, act, busy, go, held, sample }: LiftProps & { s: Session }) {
  const [on, setOn] = useState(false), [feel, setFeel] = useState<Feel | null>(null), [note, setNote] = useState(''), left = s.lifts.filter((l) => l.aim && worked(l).length < l.aim.sets), some = s.lifts.some((l) => l.sets.length);
  const drop = () => void act('floor-session-delete', { sessionId: s.id }).then((r) => { if (r) go('lift'); });
  if (!on) return <div className={css.finish}><button type="button" className={some ? css.go : css.quiet} disabled={!some} onClick={() => setOn(true)}>Finish</button><Remove what={s.name} label="Discard" busy={busy || (!sample && !!held?.steps.length)} onYes={drop} /></div>;
  return (
    <section className={css.card} aria-label="Finish"><header><h2>How was it?</h2></header>
      <div className={css.choice}>{(Object.keys(FEELS) as Feel[]).map((f) => <button key={f} type="button" aria-pressed={feel === f} onClick={() => setFeel(feel === f ? null : f)}>{FEELS[f]}</button>)}</div>
      <label className={css.field}><span>Anything to remember</span><textarea name="note" value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} /></label>
      {left.length > 0 && <p className={css.note}>Not finished: {left.map((l) => l.name).join(', ')}. That’s fine.</p>}
      <div className={css.row}><button type="button" className={css.go} onClick={() => void log('floor-finish', { sessionId: s.id, effort: feel || undefined, note })}>Finish session</button><button type="button" className={css.link} onClick={() => setOn(false)}>Keep going</button></div>
    </section>
  );
}
