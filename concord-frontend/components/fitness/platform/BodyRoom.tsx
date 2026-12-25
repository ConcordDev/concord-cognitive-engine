'use client';

/** Body weight, sleep and resting heart rate as readings with a trend. No calories, no target weight, no verdict. */
import { useState } from 'react';
import { readAppleHealth, readDailyCsv, type Reading } from './files';
import { Card, day, Field, Fold, inUnit, lasted, many, num, plusDays, Remove, Slip, Trend, weigh, type BodyRow, type RoomProps } from './kit';
import css from './platform.module.css';

const SPAN = [['8 weeks', 56], ['6 months', 182], ['A year', 365], ['All', 0]] as const;
export default function BodyRoom(p: RoomProps) {
  const { b, act, busy, sample } = p, u = b.settings.unit, [span, setSpan] = useState(56), rows = (k: BodyRow['kind']) => b.body.rows.filter((r) => r.kind === k), weights = rows('weight'), t = b.body.trend, now = t.line.at(-1), from = span ? [plusDays(b.today, -span), weights[0]?.day || b.today].sort().at(-1)! : weights[0]?.day || b.today, tape = b.settings.unit === 'lb' ? 'in' : 'cm', sayTape = (cm: number) => `${Math.round((tape === 'in' ? cm / 2.54 : cm) * 10) / 10} ${tape}`;
  const seen = (k: BodyRow['kind']) => { const r = rows(k); return r.filter((x) => x.day >= plusDays(b.today, -90)); }, mean = (r: BodyRow[], n = 7) => { const l = r.filter((x) => x.day > plusDays(b.today, -n)); return l.length ? l.reduce((a, x) => a + x.value, 0) / l.length : null; };
  return (
    <div className={css.bench} data-two="">
      <div className={css.col}>
        <section className={css.oak} aria-label="Body weight"><div className={css.call}><div><p>Body weight</p><h1>{now ? weigh(now.kg, u) : 'Weigh in'}</h1><p>{now ? `7-day average${t.perWeek !== null ? `. ${Math.abs(t.perWeek) < 0.05 ? 'Holding steady' : `${t.perWeek > 0 ? 'Up' : 'Down'} about ${Math.abs(inUnit(t.perWeek, u))} ${u} a week`} over four weeks` : ''}.` : 'One reading a day at most. The trend does the talking.'}</p></div></div>
          {weights.length > 0 && <div className={css.panel}><div className={css.tabs}>{SPAN.map(([x, n]) => <button key={x} type="button" aria-pressed={span === n} onClick={() => setSpan(n)}>{x}</button>)}</div><Trend dots={weights.map((r) => ({ day: r.day, v: r.value }))} line={t.line.map((r) => ({ day: r.day, v: r.kg }))} from={from} to={b.today} say={(v) => weigh(v, u)} label={`Body weight since ${day(from)}`} /><p className={css.note}>Dots are what the scale said. The line averages the last seven days, because one day is mostly water.</p></div>}</section>
        <div className={css.three} data-pairs="">
          {([['sleep', 'Sleep', (v: number) => lasted(v * 60)], ['restHr', 'Resting heart rate', (v: number) => `${Math.round(v)} bpm`], ['hrv', 'Heart rate variability', (v: number) => `${Math.round(v)} ms`]] as const).map(([k, title, say]) => { const r = seen(k), m = mean(r); return <Card key={k} title={title}>{r.length ? <><p className={css.big}>{say(m ?? r.at(-1)!.value)}<small>{m === null ? day(r.at(-1)!.day) : '7-day average'}</small></p>{r.length > 1 && <Trend dots={r.map((x) => ({ day: x.day, v: x.value }))} from={r[0].day} to={b.today} say={say} label={title} />}</> : <p className={css.note}>Nothing yet. Add one with today’s weigh-in{k === 'hrv' ? ', from an app or watch that measures it' : ' or from a watch or phone'}.</p>}</Card>; })}
          <Card title="Tape measure"><TapeRows p={p} say={sayTape} /><Fold title="Add measurements">{(close) => <Slip label="Tape measure" onSave={async (f) => { const r = await act('floor-body-save', { day: f.get('day'), inches: tape === 'in', ...Object.fromEntries(Object.keys(b.body.tape).map((k) => [k, num(f.get(k))])) }); if (r) close(); return r; }}><Field label="Day"><input name="day" type="date" max={b.today} defaultValue={b.today} /></Field>{Object.entries(b.body.tape).map(([k, x]) => <Field key={k} label={`${x}, ${tape}`}><input name={k} inputMode="decimal" /></Field>)}<button type="submit" className={css.go} disabled={busy}>Save</button></Slip>}</Fold></Card>
        </div>
      </div>
      <aside className={css.col}>
        <Card title="Add a reading"><Slip label="Add a reading" onSave={(f) => act('floor-body-save', { day: f.get('day'), weight: num(f.get('weight')), sleep: num(f.get('sleep')), restHr: num(f.get('restHr')), hrv: num(f.get('hrv')) })}><Field label="Day"><input name="day" type="date" max={b.today} defaultValue={b.today} /></Field><Field label={`Weight, ${u}`}><input name="weight" inputMode="decimal" /></Field><Field label="Sleep, hours"><input name="sleep" inputMode="decimal" /></Field><Field label="Resting heart rate"><input name="restHr" inputMode="numeric" /></Field><Field label="HRV, ms"><input name="hrv" inputMode="numeric" /></Field><button type="submit" className={css.go} disabled={busy}>Save</button></Slip><p className={css.note}>Fill in any of them. Mind reads the same readings, so you only add them once.</p></Card>
        {!sample && <Bring {...p} />}
        <Card title="Readings">{b.body.rows.length ? <Readings {...p} /> : <p className={css.note}>What you add shows here, and can be deleted here.</p>}</Card>
      </aside>
    </div>
  );
}
function TapeRows({ p: { b, act, busy }, say }: { p: RoomProps; say: (cm: number) => string }) {
  const by = Object.entries(b.body.tape).map(([k, name]) => ({ k, name, all: b.body.measures.filter((m) => m.what === k).sort((x, y) => x.day.localeCompare(y.day)) })).filter((x) => x.all.length); if (!by.length) return <p className={css.note}>For when the scale doesn’t show what you see.</p>;
  return <ul className={css.pairs}>{by.map(({ k, name, all }) => { const a = all[0], z = all.at(-1)!; return <li key={k}><span><b>{name} {say(z.cm)}</b><small>{all.length > 1 ? `${say(a.cm)} on ${day(a.day)}` : day(z.day)}</small></span><Remove what={`${name.toLowerCase()} on ${day(z.day)}`} busy={busy} onYes={() => void act('floor-body-delete', { id: z.id })} /></li>; })}</ul>;
}
const NAMES = { weight: 'Weight', sleep: 'Sleep', restHr: 'Resting heart rate', hrv: 'HRV' };
function Readings({ b, act, busy }: RoomProps) {
  const [n, setN] = useState(8), rows = [...b.body.rows].reverse(), u = b.settings.unit, say = (r: { kind: BodyRow['kind']; value: number }) => (r.kind === 'weight' ? weigh(r.value, u) : r.kind === 'sleep' ? lasted(r.value * 60) : `${r.value} ${r.kind === 'hrv' ? 'ms' : 'bpm'}`);
  return <><ul className={css.pairs}>{rows.slice(0, n).map((r) => <li key={r.id}><span><b>{say(r)}</b><small>{NAMES[r.kind]}, {day(r.day)}</small></span><Remove what={`${NAMES[r.kind].toLowerCase()} on ${day(r.day)}`} busy={busy} onYes={() => void act('floor-body-delete', { id: r.id })} /></li>)}</ul>{rows.length > n && <button type="button" className={css.quiet} onClick={() => setN(n + 20)}>Show more</button>}</>;
}
function Bring({ act, busy, b }: RoomProps) {
  const [mb, setMb] = useState<number | null>(null), [got, setGot] = useState<Reading[] | null>(null), [why, setWhy] = useState(''), count = (k: Reading['kind']) => got?.filter((r) => r.kind === k).length || 0;
  const send = async () => { for (let i = 0; got && i < got.length; i += 3500) if (!(await act('floor-body-import', { rows: got.slice(i, i + 3500) }))) return; setGot(null); };
  return <Card title="From a watch or a phone"><Fold title="Open an export"><div className={css.stack}><p className={css.note}>On the iPhone: Health, your picture, Export All Health Data. Pick the .zip here. It’s read on this device and can take a minute. Apple’s HRV is left out, because it’s measured a different way.</p><p className={css.note}>Whoop, Oura, Fitbit, a scale or your own sheet: pick the daily .csv. It takes weight, sleep, resting heart rate and HRV by date.</p>
    <input type="file" accept=".zip,.xml,.csv" aria-label="Health export" onChange={(e) => { const f = e.target.files?.[0]; setGot(null); setWhy(''); if (f) { setMb(0); (/\.csv$/i.test(f.name) ? f.text().then((t) => readDailyCsv(t, b.settings.unit)) : readAppleHealth(f, setMb)).then(setGot, (x: Error) => setWhy(x.message)).finally(() => setMb(null)); } }} />{mb !== null && <p role="status">Reading, {mb.toLocaleString()} MB so far</p>}{why && <p className={css.warn} role="alert">{why}</p>}
    {got && <><p>{many(count('weight'), 'weigh-in')}, {many(count('sleep'), 'night')}, {many(count('restHr'), 'day')} of resting heart rate{count('hrv') ? ` and ${many(count('hrv'), 'day')} of HRV` : ''}.</p><button type="button" className={css.go} disabled={busy} onClick={() => void send()}>Add them</button></>}</div></Fold></Card>;
}
