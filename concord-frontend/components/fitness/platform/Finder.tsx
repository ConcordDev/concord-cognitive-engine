'use client';

/** Finding an exercise: by name, by muscle or by what's to hand. Anything not in the list can be typed. */
import { useState } from 'react';
import { useExercises, type Board, type Mode } from './kit';
import css from './platform.module.css';

const KITS = ['barbell', 'dumbbell', 'machine', 'cable', 'body only', 'kettlebells', 'bands'];
const kit = (k: string) => (k === 'body only' ? 'No equipment' : k[0].toUpperCase() + k.slice(1));
const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
export default function Finder({ b, onPick, label = 'Add an exercise', busy, onClose }: { b: Board; onPick: (x: { ex: string | null; name: string; mode: Mode }) => void; label?: string; busy?: boolean; onClose?: () => void }) {
  const all = useExercises(), [q, setQ] = useState(''), [muscle, setMuscle] = useState(''), [gear, setGear] = useState(''), words = plain(q).split(' ').filter(Boolean), muscles = [...new Set(all.flatMap((x) => x.does))].sort();
  const often = new Map(b.often.map((x, i) => [x.ex, b.often.length - i])), hit = all.filter((x) => (!muscle || x.does.includes(muscle)) && (!gear || x.kit === gear) && words.every((w) => plain(x.name).includes(w)));
  const shown = (words.length || muscle || gear ? hit.sort((x, y) => (often.get(y.id) || 0) - (often.get(x.id) || 0) || Number(plain(y.name).startsWith(words[0] || '~')) - Number(plain(x.name).startsWith(words[0] || '~')) || x.name.length - y.name.length).slice(0, 40).map((x) => ({ ex: x.id as string | null, name: x.name, mode: x.mode, sub: [x.does.join(', '), x.kit && kit(x.kit)].filter(Boolean).join(' · ') })) : b.often.map((x) => ({ ex: x.ex, name: x.name, mode: x.mode, sub: 'You do this one' })));
  const own = q.trim() && !shown.some((x) => plain(x.name) === plain(q));
  return (
    <div className={css.finder} role="group" aria-label={label}>
      <div className={css.row}><input type="search" autoFocus value={q} onChange={(e) => setQ(e.target.value)} aria-label={label} placeholder={all.length ? `Search ${all.length} exercises` : 'Type an exercise'} />{onClose && <button type="button" className={css.quiet} onClick={onClose}>Close</button>}</div>
      <div className={css.pair}><select value={muscle} aria-label="Muscle" onChange={(e) => setMuscle(e.target.value)}><option value="">Any muscle</option>{muscles.map((m) => <option key={m} value={m}>{m[0].toUpperCase() + m.slice(1)}</option>)}</select><select value={gear} aria-label="Equipment" onChange={(e) => setGear(e.target.value)}><option value="">Any equipment</option>{KITS.map((k) => <option key={k} value={k}>{kit(k)}</option>)}</select></div>
      <ul>{shown.map((x) => <li key={x.ex || x.name}><button type="button" disabled={busy} onClick={() => onPick(x)}><b>{x.name}</b><small>{x.sub}</small></button></li>)}
        {own && <li><button type="button" disabled={busy} onClick={() => onPick({ ex: null, name: q.trim(), mode: 'load' })}><b>Add “{q.trim()}”</b><small>Your own exercise</small></button></li>}</ul>
      {!shown.length && !own && <p className={css.note}>{words.length || muscle || gear ? 'Nothing matches. Type a name to add your own.' : 'Search, or type your own.'}</p>}
    </div>
  );
}
