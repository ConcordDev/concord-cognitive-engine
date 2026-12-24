'use client';

/** The budget here is time: hours planned against hours used. */
import { useState, type FormEvent } from 'react';
import { Card, Field, Remove, day, many, run, today, type RoomProps } from './kit';
import css from './board.module.css';

export default function BudgetRoom({ w, act, busy, go }: RoomProps) {
  const [f, setF] = useState({ campaignId: w.campaigns[0]?.id || '', hours: '', date: today(), note: '' });
  const rows = w.campaigns.filter((c) => c.effortPlannedHours != null || c.effortRecordedHours > 0);
  const top = Math.max(1, ...rows.map((c) => Math.max(c.effortPlannedHours || 0, c.effortRecordedHours)));
  const log = w.campaigns.flatMap((c) => c.effortEntries.map((e) => ({ ...e, c }))).sort((a, b) => b.date.localeCompare(a.date));
  async function add(e: FormEvent) { e.preventDefault(); if (await act(async () => { await run('board-effort-record', { ...f, hours: Number(f.hours), today: today() }); return 'Time added.'; })) setF({ ...f, hours: '', note: '' }); }
  return (
    <div className={css.cols}>
      <div className={css.stack}>
        <Card title="Your time" aside={<span className={css.note}>{w.hours.planned ? `${w.hours.used.toLocaleString()} of ${many(w.hours.planned, 'planned hour')} used` : `${many(w.hours.used, 'hour')} used`}</span>}>
          {rows.length ? <div className={css.pad}>{rows.map((c) => { const over = c.effortPlannedHours != null && c.effortRecordedHours > c.effortPlannedHours; return <div key={c.id} className={css.bar} data-plan={c.effortPlannedHours == null ? 'none' : 'set'}><button type="button" className={css.link} onClick={() => go('campaigns', c.id)}>{c.name}</button><i style={{ '--w': `${(c.effortRecordedHours / top) * 100}%`, '--p': `${((c.effortPlannedHours || 0) / top) * 100}%` } as React.CSSProperties} data-over={over || undefined} /><b>{c.effortRecordedHours}h</b><small>{c.effortPlannedHours == null ? 'nothing planned' : over ? `${Math.round((c.effortRecordedHours - c.effortPlannedHours) * 100) / 100}h over the ${c.effortPlannedHours}h planned` : `of ${c.effortPlannedHours}h planned`}</small></div>; })}</div>
            : <p className={css.lead}>Set planned hours in a campaign&apos;s details, then add the time you spend. You will see where your week goes.</p>}
        </Card>
        {log.length > 0 && <Card title="Time spent"><ul className={css.log}>{log.map((e) => <li key={e.id}><span>{day(e.date)}</span><span><b>{e.c.name}</b>{e.note && <small>{e.note}</small>}</span><b>{e.hours}h</b><Remove what={`${e.hours} hours on ${day(e.date)}`} busy={busy} onYes={() => void act(async () => { await run('board-effort-delete', { campaignId: e.c.id, entryId: e.id }); return 'Time removed.'; })} /></li>)}</ul></Card>}
      </div>
      <Card title="Add time">{w.campaigns.length ? <form className={css.pad} onSubmit={add}>
        <Field label="Campaign"><select value={f.campaignId} onChange={(e) => setF({ ...f, campaignId: e.target.value })}>{w.campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        <div className={css.two}><Field label="Hours"><input type="number" required min="0.25" max="24" step="0.25" value={f.hours} onChange={(e) => setF({ ...f, hours: e.target.value })} /></Field><Field label="Date"><input type="date" required max={today()} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field></div>
        <Field label="What you did (optional)"><input maxLength={200} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
        <button className={css.main} disabled={busy}>Add time</button>
      </form> : <p className={css.lead}>Start a campaign first.</p>}</Card>
    </div>
  );
}
