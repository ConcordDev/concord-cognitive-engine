'use client';

/** A workout to keep and start again: exercises, sets, a range of reps and the rest between. */
import { useState } from 'react';
import type { LiftProps } from './LiftRoom';
import Finder from './Finder';
import { Copy, Field, Remove, whole, type Routine, type RoutineLift } from './kit';
import css from './platform.module.css';

export default function WorkoutForm({ b, act, busy, go, was, sample }: LiftProps & { was: Routine | null }) {
  const [name, setName] = useState(was?.name || ''), [about, setAbout] = useState(was?.about || ''), [lifts, setLifts] = useState<RoutineLift[]>(was?.lifts || []), [adding, setAdding] = useState(!was), [by, setBy] = useState(b.settings.name || ''), shared = was && b.shared[was.id];
  const set = (i: number, more: Partial<RoutineLift>) => setLifts((l) => l.map((x, k) => (k === i ? { ...x, ...more } : x))), move = (i: number, to: number) => setLifts((l) => { const n = [...l], [x] = n.splice(i, 1); n.splice(to, 0, x); if (n[0]?.pair) n[0] = { ...n[0], pair: null }; return n; });
  const save = async () => { const r = await act('floor-routine-save', { id: was?.id, name, about, lifts }), id = (r?.routine as { id?: string } | undefined)?.id; if (id && !was) go('lift', id); }, n = (v: string) => Math.max(0, Math.round(Number(v) || 0));
  return (
    <div className={css.bench} data-two="">
      <section className={css.oak} aria-label={was?.name || 'New workout'}>
        <div className={css.call}><div><p>{was ? 'Your workout' : 'New workout'}</p><h1>{name || 'Name it'}</h1></div><button type="button" className={css.quiet} onClick={() => go('lift')}>Back</button></div>
        <div className={css.panel}><div className={css.slip}><Field label="Name" wide><input name="name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="Squat day" /></Field><Field label="What it’s for" wide><input name="about" value={about} maxLength={300} onChange={(e) => setAbout(e.target.value)} /></Field></div>
          <ol className={css.plans}>{lifts.map((l, i) => <li key={`${l.ex || l.name}${i}`} data-pair={l.pair || undefined}><h3>{l.name}</h3>
            <div className={css.fourth}><Field label="Sets"><input name="sets" inputMode="numeric" value={l.sets || ''} onChange={(e) => set(i, { sets: n(e.target.value) })} /></Field><Field label={l.mode === 'time' ? 'Seconds, from' : 'Reps, from'}><input name="lo" inputMode="numeric" value={l.lo || ''} onChange={(e) => set(i, { lo: n(e.target.value) })} /></Field><Field label="to"><input name="hi" inputMode="numeric" value={l.hi || ''} onChange={(e) => set(i, { hi: n(e.target.value) })} /></Field><Field label="Rest, seconds"><input name="rest" inputMode="numeric" value={l.rest} onChange={(e) => set(i, { rest: n(e.target.value) })} /></Field></div>
            <div className={css.row}>{i > 0 && <label className={css.tick}><input name="pair" type="checkbox" checked={!!l.pair} onChange={(e) => set(i, { pair: e.target.checked || null })} />Back to back with the one above</label>}<button type="button" className={css.quiet} aria-label={`Move ${l.name} up`} disabled={!i} onClick={() => move(i, i - 1)}>↑</button><button type="button" className={css.quiet} aria-label={`Move ${l.name} down`} disabled={i === lifts.length - 1} onClick={() => move(i, i + 1)}>↓</button><button type="button" className={css.link} aria-label={`Take out ${l.name}`} onClick={() => setLifts(lifts.filter((_, k) => k !== i))}>Take out</button></div></li>)}</ol>
          {adding ? <Finder b={b} onPick={(x) => { setLifts([...lifts, { ...x, sets: 3, lo: x.mode === 'time' ? 30 : 8, hi: x.mode === 'time' ? 60 : 12, rest: b.settings.rest }]); setAdding(false); }} onClose={lifts.length ? () => setAdding(false) : undefined} /> : <button type="button" className={css.quiet} onClick={() => setAdding(true)}>Add an exercise</button>}
          <div className={css.row}><button type="button" className={css.go} disabled={busy || !name.trim() || !lifts.length} onClick={() => void save()}>Save workout</button>{was && <Remove what={was.name} busy={busy} onYes={() => void act('floor-routine-delete', { id: was.id }).then((r) => { if (r) go('lift'); })} />}</div></div>
      </section>
      <aside className={css.col}>{was && <section className={css.card} aria-label="Share it"><header><h2>Share it</h2></header>
        {sample ? <p className={css.note}>With your own account, a workout can have a page anyone can open and start from.</p> : shared ? <><p>Anyone with the link can open this workout and take a copy. Your sets and weights aren’t on it.</p><p className={css.linkline}>{whole(shared.link)}</p><div className={css.row}><Copy text={whole(shared.link)} className={css.go} /><a className={css.quiet} href={shared.link} target="_blank" rel="noreferrer">Open it</a></div>{shared.stale && <p className={css.warn}>You’ve changed it since. <button type="button" className={css.link} disabled={busy} onClick={() => void act('floor-share', { routineId: was.id, by: shared.by })}>Update the page</button></p>}<button type="button" className={css.link} disabled={busy} onClick={() => void act('floor-share', { routineId: was.id, stop: true })}>Stop sharing</button></>
          : <><p className={css.note}>Makes a page with this workout on it. Not your sets, not your weights.</p><Field label="From (leave empty to share without a name)"><input name="by" value={by} maxLength={60} onChange={(e) => setBy(e.target.value)} /></Field><button type="button" className={css.go} disabled={busy} onClick={() => void act('floor-share', { routineId: was.id, by })}>Make a link</button></>}</section>}
        <p className={css.note}>Give reps as a range. When every set reaches the top of it, the next session asks for more weight.</p></aside>
    </div>
  );
}
