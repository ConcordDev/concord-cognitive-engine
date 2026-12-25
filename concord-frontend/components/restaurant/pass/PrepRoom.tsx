'use client';

import { useState } from 'react';
import { Card, Field, day, num, today, type RoomProps } from './kit';
import css from './pass.module.css';

interface Job { name: string; station: string; per: string; unit: string }
const blank = (station = 'Larder'): Job => ({ name: '', station, per: '', unit: 'portions' });

export default function PrepRoom({ b, act, busy, open }: RoomProps) {
  const lists = b.prepLists.filter((p) => p.date === b.date);
  const older = [...b.prepLists].filter((p) => p.date < b.date).sort((x, y) => y.date.localeCompare(x.date))[0];
  const [jobs, setJobs] = useState<Job[]>([blank()]);
  const [ticking, setTicking] = useState<string | null>(null);
  const [covers, setCovers] = useState('');
  const edit = (i: number, k: keyof Job, v: string) => setJobs(jobs.map((j, n) => (n === i ? { ...j, [k]: v } : j)));
  // The tick shows at once and is put back if the server refuses it.
  const tick = async (prepId: string, taskIndex: number, done: boolean) => { setTicking(`${prepId}:${taskIndex}`); await act('pass-prep-toggle', { prepId, taskIndex, done }, ' '); setTicking(null); };
  const save = async () => {
    const r = await act('pass-prep-save', { date: b.date, covers: num(covers || String(b.tonight.covers || '')), tasks: jobs.filter((j) => j.name.trim()).map((j) => ({ name: j.name, station: j.station, qtyPerCover: num(j.per), unit: j.unit })) }, 'Prep list is on the rail.');
    if (r) { setJobs([blank()]); setCovers(''); }
  };
  return (
    <div className={css.split}>
      <div className={css.col}>
        {!lists.length && <Card title={b.date === today() ? 'Tonight’s prep' : `Prep for ${day(b.date)}`}><p className={css.none}>No list for this day yet. Write one and it scales to the covers you choose.</p></Card>}
        {lists.map((p) => (
          <Card key={p.id} title={`Prep for ${p.covers}`} className={open === p.id ? css.lit : undefined} aside={<span className={css.note}>{p.doneCount === p.tasks.length ? 'All done' : `${p.doneCount} of ${p.tasks.length} done`}</span>}>
            <progress className={css.bar} max={p.tasks.length} value={p.doneCount} aria-label="Prep done" />
            {[...new Set(p.tasks.map((t) => t.station))].map((s) => (
              <div key={s} className={css.station}><h3>{s}</h3>
                <ul>{p.tasks.map((t, i) => t.station === s && (
                  <li key={i}><label data-done={t.done || undefined}><input type="checkbox" checked={ticking === `${p.id}:${i}` ? !t.done : t.done} disabled={busy} onChange={(e) => tick(p.id, i, e.target.checked)} /><span>{t.name}</span>{t.scaledQty != null && <b>{t.scaledQty.toLocaleString()} {t.unit}</b>}</label></li>
                ))}</ul>
              </div>
            ))}
          </Card>
        ))}
      </div>
      <Card title="Write a list" aside={older && <button type="button" className={css.link} onClick={() => setJobs(older.tasks.map((t) => ({ name: t.name, station: t.station, per: t.qtyPerCover == null ? '' : String(t.qtyPerCover), unit: t.unit })))}>Start from {day(older.date)}</button>}>
        <form className={css.slip} aria-label="Write a prep list" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <Field label="Covers to prep for" wide><input type="number" min={1} max={10000} value={covers} onChange={(e) => setCovers(e.target.value)} placeholder={b.tonight.covers ? `${b.tonight.covers} in the book` : ''} required={!b.tonight.covers} /></Field>
          <div className={css.jobs}>
            {jobs.map((j, i) => (
              <fieldset key={i}><legend className="sr-only">Job {i + 1}</legend>
                <Field label="Job" wide><input value={j.name} onChange={(e) => edit(i, 'name', e.target.value)} placeholder="Portion salmon" required={i === 0} /></Field>
                <Field label="Station"><input value={j.station} onChange={(e) => edit(i, 'station', e.target.value)} /></Field>
                <Field label="Each cover"><input inputMode="decimal" value={j.per} onChange={(e) => edit(i, 'per', e.target.value)} /></Field>
                <Field label="Unit"><input value={j.unit} onChange={(e) => edit(i, 'unit', e.target.value)} /></Field>
              </fieldset>
            ))}
          </div>
          <div className={`${css.row} ${css.whole}`}><button type="button" className={css.quiet} onClick={() => setJobs([...jobs, blank(jobs[jobs.length - 1]?.station)])}>Add another job</button>
          <button className={css.go} disabled={busy}>Save list</button></div>
        </form>
      </Card>
    </div>
  );
}
