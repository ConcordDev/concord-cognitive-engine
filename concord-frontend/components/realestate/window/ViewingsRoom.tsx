'use client';

/** Going to see homes: what is planned, and what you thought afterwards. */
import { useState } from 'react';
import { WorkThread } from '@/components/threads/WorkThread';
import { Card, clock, day, Field, HomePick, nameOf, plusDays, run, today, Verdicts, type RoomProps, type Viewing } from './kit';
import css from './window.module.css';

const zone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return undefined; } };

function Thoughts({ v, act, busy }: { v: Viewing; act: RoomProps['act']; busy: boolean }) {
  const [typed, setTyped] = useState(v.thoughts);
  return <form className={css.thoughts} onSubmit={(e) => { e.preventDefault(); void act(async () => { await run('viewing-thoughts', { id: v.id, thoughts: typed, seen: true }); return 'Saved. It shows when you compare homes.'; }); }}><textarea aria-label={`What you thought of ${v.listingTitle}`} rows={2} maxLength={2000} placeholder="What did you think?" value={typed} onChange={(e) => setTyped(e.target.value)} /><button type="submit" className={css.btn} disabled={busy || typed === v.thoughts}>Save</button></form>;
}

export default function ViewingsRoom({ w, act, busy, go, open }: RoomProps) {
  const now = today();
  const homes = w.places;
  const [pick, setPick] = useState(open || '');
  const home = homes.find((h) => h.id === pick) || homes[0];
  const [date, setDate] = useState(home?.openHouse && home.openHouse.date >= now ? home.openHouse.date : plusDays(now, 1));
  const [time, setTime] = useState(home?.openHouse?.startTime || '11:00');
  const [notes, setNotes] = useState('');
  const [calendar, setCalendar] = useState(true);
  const live = w.viewings.filter((v) => v.status !== 'cancelled');
  const coming = live.filter((v) => v.date >= now && !v.seen);
  const shown = coming.find((v) => v.listingId === home?.id) || coming[0];
  const past = live.filter((v) => v.date < now || v.seen).reverse();
  const doors = homes.filter((h) => h.openHouse && h.openHouse.date >= now && !coming.some((v) => v.listingId === h.id && v.date === h.openHouse!.date));
  const toCalendar = async (id: string) => { await run('viewing-confirm', { id, tz: zone() }); };
  const plan = () => act(async () => {
    const r = await run<{ viewing: Viewing }>('viewing-request', { listingId: home.id, date, time, notes, today: now });
    setNotes('');
    const when = `${nameOf(home)}, ${day(date, true)} at ${clock(time)}`;
    if (!calendar) return `Planned: ${when}.`;
    try { await toCalendar(r.viewing.id); return `Planned and in your Calendar: ${when}.`; }
    catch (e) { return `Planned: ${when}. ${(e as Error).message}`; }
  });
  if (!home) return <Card title="Viewings"><p className={css.hint}>Add a home first. <button type="button" className={css.link} onClick={() => go('listings')}>Go to your homes</button></p></Card>;
  return (
    <div className={css.cols}>
      {shown && <WorkThread on={`realestate.viewing:${shown.id}`} within="realestate" stamp={shown.status} onChange={() => void act(async () => '')} />}
      <div className={css.stack}>
        <Card title="Coming up">
          {!coming.length && <p className={css.hint}>No viewings planned.</p>}
          <ul className={css.list}>{coming.map((v) => (
            <li key={v.id} className={css.visit}>
              <time dateTime={v.date}><b>{Number(v.date.slice(8))}</b>{new Date(`${v.date}T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', timeZone: 'UTC' })}</time>
              <div><button type="button" className={css.name} onClick={() => go('listings', v.listingId)}>{v.listingTitle}</button><small>{[v.date === now ? 'Today' : day(v.date, true).split(',')[0], clock(v.time), v.address !== v.listingTitle && v.address].filter(Boolean).join(', ')}</small>{v.notes && <small>{v.notes}</small>}<small data-ok={v.status === 'booked' || undefined}>{v.status === 'booked' ? 'In your Calendar' : 'Only here, not in your Calendar'}</small></div>
              <span className={css.row}>
                {v.status === 'requested' && <button type="button" className={css.btn} disabled={busy} onClick={() => void act(async () => { await toCalendar(v.id); return `${v.listingTitle} is in your Calendar.`; })}>Put in Calendar</button>}
                {v.date <= now && <button type="button" className={css.btn} disabled={busy} onClick={() => void act(async () => { await run('viewing-thoughts', { id: v.id, seen: true }); })}>I have been</button>}
                <button type="button" className={css.link} disabled={busy} aria-label={`Cancel the viewing of ${v.listingTitle}`} onClick={() => void act(async () => { const r = await run<{ calendar: string }>('viewing-cancel', { id: v.id }); return `Viewing cancelled${r.calendar === 'removed' ? ' and taken out of your Calendar' : r.calendar === 'still there' ? '. It is still in your Calendar, so remove it there' : ''}. If you booked it with the agent, tell them too.`; })}>Cancel</button>
              </span>
            </li>))}</ul>
          {doors.length > 0 && <ul className={css.list} aria-label="Open houses">{doors.map((h) => <li key={h.id}><div><b>Open house at {nameOf(h)}</b><small>{day(h.openHouse!.date, true)}{h.openHouse!.startTime ? `, ${clock(h.openHouse!.startTime)}` : ''}{h.openHouse!.endTime ? ` to ${clock(h.openHouse!.endTime)}` : ''}</small></div><button type="button" className={css.btn} onClick={() => { setPick(h.id); setDate(h.openHouse!.date); setTime(h.openHouse!.startTime || '11:00'); }}>Plan to go</button></li>)}</ul>}
        </Card>
        {past.length > 0 && <Card title="Homes you have seen"><ul className={css.list}>{past.map((v) => { const h = homes.find((x) => x.id === v.listingId); return <li key={v.id} className={css.seen}><div className={css.split}><div><button type="button" className={css.name} onClick={() => go('listings', v.listingId)}>{v.listingTitle}</button><small>{day(v.date)}</small></div>{h && <Verdicts home={h} act={act} busy={busy} />}</div><Thoughts key={v.thoughts} v={v} act={act} busy={busy} /></li>; })}</ul></Card>}
      </div>
      <Card title="Plan a viewing">
        <form className={css.pad} onSubmit={(e) => { e.preventDefault(); void plan(); }}>
          <HomePick homes={homes} value={home.id} onChange={setPick} />
          <div className={css.two}><Field label="Day"><input type="date" required min={now} value={date} onChange={(e) => setDate(e.target.value)} /></Field><Field label="Time"><input type="time" required value={time} onChange={(e) => setTime(e.target.value)} /></Field></div>
          <Field label="To remember"><textarea rows={3} maxLength={500} placeholder="Ask about the roof. Meet the agent at the side door." value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
          <label className={css.check}><input type="checkbox" checked={calendar} onChange={(e) => setCalendar(e.target.checked)} />Put it in my Calendar</label>
          <button type="submit" className={css.main} disabled={busy || !date || !time}>Plan it</button>
          <p className={css.note}>This is your own plan. Concord does not contact the agent, so book the time with them yourself.</p>
        </form>
      </Card>
    </div>
  );
}
