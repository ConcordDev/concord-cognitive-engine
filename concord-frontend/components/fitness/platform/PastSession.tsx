'use client';

/** One finished session, to read, put right, repeat or keep as a workout. */
import { useState } from 'react';
import type { LiftProps } from './LiftRoom';
import { newId } from './held';
import { clock, day, FEELS, Field, Fold, heap, lasted, many, num, Remove, saySet, SETS, Slip, typed, worked, type Feel, type Session } from './kit';
import css from './platform.module.css';

export default function PastSession({ b, act, log, busy, go, s }: LiftProps & { s: Session }) {
  const u = b.settings.unit, [fix, setFix] = useState<string | null>(null);
  return (
    <section className={css.oak} aria-label={s.name}>
      <div className={css.call}><div><p>{day(s.day, { weekday: 'long', year: 'numeric' })}</p><h1>{s.name}</h1><p>{[many(s.sets, 'set'), s.kg && `${heap(s.kg, u)} lifted`, s.minutes && lasted(s.minutes), s.effort && FEELS[s.effort]].filter(Boolean).join(' · ')}</p></div>
        <div className={css.row}><button type="button" className={css.go} disabled={busy || !!b.live} onClick={() => void log('floor-start', { id: newId(), repeatId: s.id }).then(() => go('lift'))}>Do it again</button><button type="button" className={css.quiet} disabled={busy} onClick={() => void act('floor-routine-save', { sessionId: s.id, name: s.name }).then((r) => { const id = (r?.routine as { id?: string } | undefined)?.id; if (id) go('lift', id); })}>Keep as a workout</button><button type="button" className={css.quiet} onClick={() => go('lift')}>Back</button></div></div>
      <div className={css.panel}>
        <ul className={css.done}>{s.lifts.map((l) => <li key={l.id}><h3><button type="button" className={css.link} onClick={() => go('lift', `ex:${l.ex || l.name}`)}>{l.name}</button>{l.pain && <em>Hurt</em>}</h3>
          <ol>{l.sets.map((x, i) => <li key={x.id}><button type="button" aria-expanded={fix === x.id} aria-label={`${l.name}, set ${i + 1}: ${saySet(x, l.mode, u)}. Change it`} onClick={() => setFix(fix === x.id ? null : x.id)}><b>{saySet(x, l.mode, u)}</b>{x.kind !== 'work' && <small>{SETS[x.kind]}</small>}{x.rir !== null && <small>{x.rir} left</small>}</button></li>)}</ol>
          {l.sets.filter((x) => x.id === fix).map((x) => <Slip key={x.id} label="Change this set" keep onSave={async (f) => { const r = await act('floor-set-save', { sessionId: s.id, liftId: l.id, id: x.id, unit: u, weight: num(f.get('weight')) ?? 0, ...(l.mode === 'time' ? { secs: num(f.get('n')) } : { reps: num(f.get('n')) }) }); if (r) setFix(null); return r; }}>
            <Field label={`Weight, ${u}`}><input name="weight" inputMode="decimal" defaultValue={x.kg ? typed(b.settings, x.kg) : ''} /></Field><Field label={l.mode === 'time' ? 'Seconds' : 'Reps'}><input name="n" inputMode="numeric" defaultValue={l.mode === 'time' ? x.secs : x.reps} /></Field><span className={css.row} data-wide=""><button type="submit" className={css.go} disabled={busy}>Save</button><Remove what="this set" busy={busy} onYes={() => void act('floor-set-delete', { sessionId: s.id, id: x.id })} /></span></Slip>)}
          {l.note && <p className={css.note}>{l.note}</p>}{worked(l).length === 0 && <p className={css.note}>Warm-ups only.</p>}</li>)}</ul>
        {s.note && <p>{s.note}</p>}
        <div className={css.row}><Fold title="Change the details">{(close) => <Slip label="Session details" keep onSave={async (f) => { const r = await act('floor-session-save', { sessionId: s.id, name: f.get('name'), day: f.get('day'), effort: f.get('effort') || null, note: f.get('note') }); if (r) close(); return r; }}>
          <Field label="Name"><input name="name" maxLength={80} defaultValue={s.name} /></Field><Field label="Day"><input name="day" type="date" max={b.today} defaultValue={s.day} /></Field><Field label="It felt"><select name="effort" defaultValue={s.effort || ''}><option value="">Not saying</option>{(Object.keys(FEELS) as Feel[]).map((f) => <option key={f} value={f}>{FEELS[f]}</option>)}</select></Field><Field label="Note" wide><textarea name="note" maxLength={1000} defaultValue={s.note || ''} /></Field><button type="submit" className={css.go} disabled={busy}>Save</button></Slip>}</Fold>
          <Remove what={s.name} busy={busy} onYes={() => void act('floor-session-delete', { sessionId: s.id }).then((r) => { if (r) go('lift'); })} /></div>
        {s.start && s.end && <p className={css.note}>{new Date(s.start).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })} to {new Date(s.end).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}{s.minutes && s.sets > 1 ? `, a set every ${clock((s.minutes * 60) / s.sets)}` : ''}.</p>}
      </div>
    </section>
  );
}
