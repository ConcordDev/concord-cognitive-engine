'use client';

/** Units, the bar and plates to hand, heart rate, and taking everything out again. */
import { useState } from 'react';
import { setsCsv } from './files';
import { Card, download, Field, num, Slip, type RoomProps, type Unit } from './kit';
import { barOf, gymPlates } from './plates';
import css from './platform.module.css';

const ALL: Record<Unit, number[]> = { kg: [25, 20, 15, 10, 5, 2.5, 1.25, 0.5], lb: [55, 45, 35, 25, 10, 5, 2.5, 1.25] };
/** The browser's language sets the first pick (US English starts on pounds and miles); the person still chooses. */
const usesUsUnits = () => typeof navigator !== 'undefined' && /^en-(US|LR|MM)$/i.test(navigator.language || '');
/** Asked once; the starting pick follows the browser's language, never where somebody seems to be. */
export function FirstChoice({ act, busy, onSample }: RoomProps & { onSample: () => void }) {
  const [unit, setUnit] = useState<Unit>(() => (usesUsUnits() ? 'lb' : 'kg')), [dist, setDist] = useState<'km' | 'mi'>(() => (usesUsUnits() ? 'mi' : 'km'));
  return (
    <section className={css.oak} aria-label="Before you start"><div className={css.first}>
      <h1>First, your numbers</h1><p>Weights in</p><div className={css.choice}>{(['kg', 'lb'] as const).map((u) => <button key={u} type="button" aria-pressed={unit === u} onClick={() => setUnit(u)}>{u === 'kg' ? 'Kilograms' : 'Pounds'}</button>)}</div>
      <p>Distances in</p><div className={css.choice}>{(['km', 'mi'] as const).map((u) => <button key={u} type="button" aria-pressed={dist === u} onClick={() => setDist(u)}>{u === 'km' ? 'Kilometres' : 'Miles'}</button>)}</div>
      <button type="button" className={css.go} disabled={busy} onClick={() => void act('floor-settings-save', { unit, dist }, '')}>Step on</button>
      <p>Fitness is for training and tracking. It is not medical advice. <button type="button" className={css.link} onClick={onSample}>Look around a sample first</button></p>
    </div></section>
  );
}
export default function SetUp({ b, act, look, busy, say, sample, onSample, onDone }: RoomProps & { onSample?: () => void; onDone: () => void }) {
  const s = b.settings, start = s.plates || gymPlates(s.unit), [plates, setPlates] = useState(start), pairs = (w: number) => plates.find((p) => p.w === w)?.pairs || 0;
  const change = (w: number, by: number) => setPlates((l) => [...l.filter((p) => p.w !== w), { w, pairs: Math.max(0, Math.min(20, pairs(w) + by)) }].sort((x, y) => y.w - x.w));
  const take = async (kind: 'json' | 'csv') => { try { const d = await look<Parameters<typeof setsCsv>[0]>('floor-export'); if (kind === 'json') download(`fitness-${b.today}.json`, JSON.stringify(d, null, 1), 'application/json'); else download(`sets-${b.today}.csv`, setsCsv(d), 'text/csv'); } catch (e) { say((e as Error).message, true); } };
  return (
    <div className={css.three}>
      <Card title="Units" aside={<button type="button" className={css.link} onClick={onDone}>Done</button>}>
        <div className={css.choice}>{(['kg', 'lb'] as const).map((u) => <button key={u} type="button" aria-pressed={s.unit === u} disabled={busy} onClick={() => void act('floor-settings-save', { unit: u }).then((r) => { if (r) setPlates(gymPlates(u)); })}>{u === 'kg' ? 'Kilograms' : 'Pounds'}</button>)}</div>
        <div className={css.choice}>{(['km', 'mi'] as const).map((u) => <button key={u} type="button" aria-pressed={s.dist === u} disabled={busy} onClick={() => void act('floor-settings-save', { dist: u })}>{u === 'km' ? 'Kilometres' : 'Miles'}</button>)}</div>
        <p className={css.note}>What you’ve logged stays exactly as it was and is only shown differently.</p>
        <Slip key={`${s.rest}${s.name}`} label="Rest and name" keep onSave={(f) => act('floor-settings-save', { rest: num(f.get('rest')) ?? 120, name: f.get('name') })}>
          <Field label="Usual rest, in seconds"><input name="rest" type="number" min={0} max={900} step={5} defaultValue={s.rest} /></Field><Field label="Name for your coach"><input name="name" maxLength={60} defaultValue={s.name || ''} /></Field><button type="submit" className={css.quiet} disabled={busy}>Save</button>
        </Slip>
      </Card>
      <Card title="Your bar and plates">
        <p className={css.note}>Pairs you can use. The bar is worked out from these.</p>
        <ul className={css.plates}>{ALL[s.unit].map((w) => <li key={w} data-none={!pairs(w) || undefined}><b>{w} {s.unit}</b><button type="button" aria-label={`Fewer ${w} ${s.unit} pairs`} onClick={() => change(w, -1)}>−</button><span>{pairs(w)}</span><button type="button" aria-label={`More ${w} ${s.unit} pairs`} onClick={() => change(w, 1)}>+</button></li>)}</ul>
        <Slip label="Bar" keep onSave={(f) => act('floor-settings-save', { bar: num(f.get('bar')), plates: plates.filter((p) => p.pairs) }, 'Bar and plates saved.')}><Field label={`Bar weight, ${s.unit}`}><input name="bar" inputMode="decimal" key={s.unit} defaultValue={barOf(s)} /></Field><button type="submit" className={css.go} disabled={busy}>Save bar and plates</button></Slip>
      </Card>
      <Card title="Heart rate">
        <Slip key={`${s.age}${s.maxHr}${s.restHr}`} label="Heart rate" keep onSave={(f) => act('floor-settings-save', { age: num(f.get('age')), maxHr: num(f.get('maxHr')), restHr: num(f.get('restHr')) })}>
          <Field label="Age"><input name="age" inputMode="numeric" defaultValue={s.age ?? ''} /></Field><Field label="Highest you’ve seen"><input name="maxHr" inputMode="numeric" defaultValue={s.maxHr ?? ''} /></Field><Field label="Resting"><input name="restHr" inputMode="numeric" defaultValue={s.restHr ?? ''} /></Field><button type="submit" className={css.quiet} disabled={busy}>Work out my zones</button>
        </Slip>
        {b.zones ? <><ol className={css.zones}>{b.zones.zones.map((z) => <li key={z.n} data-zone={z.n}><span>{z.name}</span><b>{z.from} to {z.to}</b></li>)}</ol><p className={css.note}>{b.zones.how}</p></> : <p className={css.note}>Add your age or the highest heart rate you’ve seen. Nothing is guessed.</p>}
      </Card>
      <Card title="Your data">
        {sample ? <p className={css.note}>With your own account, everything you log can be taken out as a file whenever you like.</p> : <><p className={css.note}>Everything you’ve logged, in files other apps can read. A route comes out as GPX from its own page.</p><div className={css.row}><button type="button" className={css.quiet} onClick={() => void take('csv')}>Every set, as CSV</button><button type="button" className={css.quiet} onClick={() => void take('json')}>Everything, as JSON</button></div></>}
        {onSample && <button type="button" className={css.link} onClick={onSample}>Look around the sample</button>}
        <p className={css.note}>Fitness is for training and tracking. It is not medical advice.</p>
      </Card>
    </div>
  );
}
