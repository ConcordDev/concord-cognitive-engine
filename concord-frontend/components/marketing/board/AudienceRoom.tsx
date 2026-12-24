'use client';

/** Groups of people who agreed to hear from you, as counts. */
import { useState, type FormEvent } from 'react';
import { Card, Field, Remove, day, many, run, today, type Group, type RoomProps } from './kit';
import css from './board.module.css';

/** The group's size every time it changed, as one line. Drawn only once there is a change to show. */
export function Trend({ g }: { g: Group }) {
  const h = g.history;
  if (h.length < 2) return <p className={css.note}>Its size over time shows here once the count changes on another day.</p>;
  const top = Math.max(...h.map((x) => x.count)), low = Math.min(...h.map((x) => x.count)), t0 = Date.parse(h[0].date), span = Date.parse(h[h.length - 1].date) - t0 || 1;
  const at = h.map((x) => `${((Date.parse(x.date) - t0) / span) * 300},${52 - ((x.count - low) / (top - low || 1)) * 44}`).join(' ');
  return <figure className={css.trend}><svg viewBox="-4 0 308 60" preserveAspectRatio="none" role="img" aria-label={`From ${h[0].count.toLocaleString()} on ${day(h[0].date)} to ${h[h.length - 1].count.toLocaleString()} on ${day(h[h.length - 1].date)}`}><polyline points={at} /></svg><figcaption><span>{day(h[0].date)}: {h[0].count.toLocaleString()}</span><span>{day(h[h.length - 1].date)}: {h[h.length - 1].count.toLocaleString()}</span></figcaption></figure>;
}

function GroupCard({ g, w, act, busy, go }: RoomProps & { g: Group }) {
  const [n, setN] = useState('1');
  const used = w.campaigns.filter((c) => c.audienceGroupId === g.id);
  const change = (action: string, said: string) => act(async () => { await run(action, { id: g.id, count: Number(n) }); setN('1'); return said; });
  return (
    <Card title={g.name} aside={<Remove what={g.name} busy={busy} onYes={() => void act(async () => { await run('board-audience-delete', { id: g.id }); return `${g.name} is removed.`; })} />}>
      <div className={css.pad}>
        <p className={css.big}><b>{g.optedInCount.toLocaleString()}</b> {g.optedInCount === 1 ? 'person' : 'people'}</p>
        {g.about && <p>{g.about}</p>}
        <p className={css.note}>Agreed through: {g.consentSource}, {day(g.consentDate, { day: 'numeric', month: 'short', year: 'numeric' })}{g.optOutCount > 0 && `. ${many(g.optOutCount, 'person has', 'people have')} left`}</p>
        <Trend g={g} />
        <div className={css.row}><Field label="How many"><input type="number" min="1" step="1" value={n} onChange={(e) => setN(e.target.value)} /></Field><button type="button" className={css.btn} disabled={busy} onClick={() => void change('board-audience-joined', 'Added to the count.')}>Joined</button><button type="button" className={css.btn} disabled={busy} onClick={() => void change('board-audience-optout', 'Taken off the count.')}>Left</button></div>
        {used.length > 0 && <p className={css.row}><span className={css.note}>Used by</span>{used.map((c) => <button key={c.id} type="button" className={css.link} onClick={() => go('campaigns', c.id)}>{c.name}</button>)}</p>}
      </div>
    </Card>
  );
}

export default function AudienceRoom(props: RoomProps) {
  const { w, act, busy } = props;
  const blank = { name: '', optedInCount: '', consentSource: '', consentDate: today(), criteria: '' };
  const [f, setF] = useState(blank);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  async function add(e: FormEvent) { e.preventDefault(); if (await act(async () => { await run('board-audience-create', { ...f, optedInCount: Number(f.optedInCount) }); return `${f.name} is added.`; })) setF(blank); }
  return (
    <div className={css.cols}>
      <div className={css.stack}>{w.audienceGroups.length ? <><div className={css.pair}>{w.audienceGroups.map((g) => <GroupCard key={g.id} {...props} g={g} />)}</div>{w.audienceGroups.length > 1 && <p className={css.note}>{w.audienceNote}</p>}</> : <Card title="Who hears from you"><p className={css.lead}>Add a group for each list you keep: newsletter readers, customers who said yes to texts, followers. You keep the names where they are; the board only needs how many.</p></Card>}</div>
      <Card title="Add a group"><form className={css.pad} onSubmit={add}>
        <Field label="Name"><input required maxLength={120} value={f.name} placeholder="Newsletter readers" onChange={set('name')} /></Field>
        <Field label="How many people"><input type="number" required min="0" step="1" value={f.optedInCount} onChange={set('optedInCount')} /></Field>
        <Field label="Where they agreed to hear from you"><input required maxLength={200} value={f.consentSource} placeholder="Signup form on our website" onChange={set('consentSource')} /></Field>
        <Field label="When"><input type="date" required max={today()} value={f.consentDate} onChange={set('consentDate')} /></Field>
        <Field label="About them (optional)"><input maxLength={300} value={f.criteria} onChange={set('criteria')} /></Field>
        <button className={css.main} disabled={busy}>Add group</button>
      </form></Card>
    </div>
  );
}
