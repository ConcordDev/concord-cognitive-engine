'use client';

import { useEffect, useState } from 'react';
import { Card, clock, dayThere, download, Field, many, nowThere, Remove, run, Slip, type Board, type Row, type RoomProps } from './kit';
import css from './box.module.css';

/** What is on now and next, on the clock where the event is. Reads the time again every half minute. */
function useOn(b: Board) {
  const [at, setAt] = useState(() => Date.now()); useEffect(() => { const t = setInterval(() => setAt(Date.now()), 30_000); return () => clearInterval(t); }, []);
  const { tz, day } = b.event, date = dayThere(tz, at), [h, m] = nowThere(tz, at).split(':').map(Number), rows = b.show.filter((x) => x.at != null);
  const mins = !day ? null : date === day ? h * 60 + m : Date.parse(date) - Date.parse(day) === 86_400_000 ? 1440 + h * 60 + m : null;
  const last = rows.reduce((n, x) => Math.max(n, x.at! + x.minutes), 0), live = mins != null && rows.length > 0 && mins <= last && mins >= rows[0].at! - 180;
  return { live, now: live ? rows.filter((x) => x.at! <= mins! && x.at! + x.minutes > mins!) : [], next: live ? rows.find((x) => x.at! > mins!) : undefined, mins };
}
export function Now({ b }: { b: Board }) {
  const { live, now, next, mins } = useOn(b); if (!b.show.length) return <p>Nothing yet. Put in what happens and when, and everyone works from the same sheet.</p>;
  return <>{live && <p className={css.onNow} role="status">{now.length ? <><b>Now:</b> {now.map((x) => x.title).join(', ')}. </> : null}{next && <><b>Next:</b> {next.title} in {many(next.at! - mins!, 'minute')}</>}</p>}
    <ol className={css.mini}>{b.show.slice(0, 8).map((x) => <li key={x.id} data-now={now.some((n) => n.id === x.id) || undefined} data-back={x.backstage || undefined}><time>{x.time ? clock(x.time) : ''}</time><span>{x.title}</span>{x.where && <small>{x.where}</small>}</li>)}</ol>{b.show.length > 8 && <p>{b.show.length - 8} more in the run of show.</p>}</>;
}
function RowForm({ x, busy, save }: { x?: Row; busy: boolean; save: (f: FormData) => Promise<unknown> }) {
  return <Slip label={x ? `Change ${x.title}` : 'Add to the run of show'} onSave={save} keep={!!x}>
    <Field label="What happens" wide><input name="title" required maxLength={160} defaultValue={x?.title} /></Field>
    <Field label="Starts"><input name="time" type="time" defaultValue={x?.time || ''} required={!!x} /></Field><Field label="Minutes"><input name="minutes" type="number" min={0} max={1440} defaultValue={x?.minutes ?? 30} /></Field>
    <Field label="Where"><input name="where" maxLength={80} defaultValue={x?.where || ''} /></Field><Field label="Who’s on it"><input name="who" maxLength={80} defaultValue={x?.who || ''} /></Field>
    <Field label="Note" wide><input name="note" maxLength={400} defaultValue={x?.note || ''} /></Field>
    <label className={css.tick} data-wide><input type="checkbox" name="backstage" defaultChecked={x?.backstage} />Backstage: keep it off the guests’ page</label>
    <button type="submit" className={css.go} disabled={busy}>{x ? 'Save the row' : 'Add it'}</button></Slip>;
}
const read = (f: FormData) => ({ title: f.get('title'), ...(f.get('time') ? { time: f.get('time') } : {}), minutes: Number(f.get('minutes') || 0), where: f.get('where'), who: f.get('who'), note: f.get('note'), backstage: f.get('backstage') === 'on' });
export default function ShowRoom({ b, act, busy, open, sample, say }: RoomProps) {
  const [edit, setEdit] = useState<string | null>(open), { live, now, next, mins } = useOn(b), id = b.event.id;
  const sheet = async () => { try { const r = sample ? await act('box-export', { eventId: id, format: 'sheet' }, ' ') : await run('box-export', { eventId: id, format: 'sheet' }); if (r) download(String(r.filename), String(r.content), String(r.mime)); } catch (e) { say((e as Error).message, true); } };
  return (
    <div className={css.split}>
      <Card title="Run of show" aside={b.show.length > 0 && <button type="button" className={css.link} onClick={() => void sheet()}>Running sheet for everyone</button>}>
        {live && <p className={css.onNow} role="status">{now.length > 0 && <><b>Now:</b> {now.map((x) => x.title).join(', ')}. </>}{next && <><b>Next:</b> {next.title} in {many(next.at! - mins!, 'minute')}</>}</p>}
        <ol className={css.show}>{b.show.map((x) => <li key={x.id} data-now={now.some((n) => n.id === x.id) || undefined} data-back={x.backstage || undefined} data-lit={open === x.id || undefined}>
          <time>{x.time ? clock(x.time) : 'Any time'}{x.minutes > 0 && x.end && <small>to {clock(x.end)}</small>}</time>
          <div><b>{x.title}</b><span>{[x.where, x.who, x.backstage && 'backstage'].filter(Boolean).join(', ')}</span>{x.note && <span>{x.note}</span>}
            {edit === x.id && <><RowForm x={x} busy={busy} save={async (f) => { const r = await act('box-show-save', { eventId: id, id: x.id, ...read(f) }); if (r) setEdit(null); return r; }} />
              <div className={css.row}><span>Running late? From here on:</span>{[-5, 5, 10, 15].map((n) => <button key={n} type="button" className={css.quiet} disabled={busy} onClick={() => void act('box-show-late', { eventId: id, id: x.id, by: n })}>{n > 0 ? `${n} min later` : `${-n} min earlier`}</button>)}<Remove what={x.title} busy={busy} onYes={() => void act('box-show-delete', { eventId: id, id: x.id })} /></div></>}</div>
          <button type="button" className={css.link} aria-expanded={edit === x.id} aria-label={`${edit === x.id ? 'Close' : 'Change'} ${x.title}`} onClick={() => setEdit(edit === x.id ? null : x.id)}>{edit === x.id ? 'Close' : 'Change'}</button></li>)}</ol>
        {!b.show.length && <p>Nothing here yet. Start with when the doors open.</p>}
      </Card>
      <div className={`${css.col} ${css.sticky}`}><Card title="Add to it"><RowForm busy={busy} save={(f) => act('box-show-save', { eventId: id, ...read(f) })} /><p className={css.note}>Leave the start empty and it follows on from the last row.</p></Card></div>
    </div>
  );
}
